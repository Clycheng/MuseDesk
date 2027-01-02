import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Eye, EyeOff, Loader2, Plug, Sparkles } from 'lucide-react';
import { ZERO_ENGINE_QUICK_PRESETS, type ZeroEngineQuickPreset } from '@/features/chat/onboardingActivationHelpers';
import { mergeAvailableModels, validateClientModelName } from '@/features/engines/engineModelHelpers';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import type { WsEnvelope } from '@/types/musedesk';

export interface ZeroEngineQuickSetupCardProps {
  hostOnline: boolean;
  onOpenEngines: () => void;
  onEngineActivated?: () => void;
}

export function ZeroEngineQuickSetupCard({ hostOnline, onOpenEngines, onEngineActivated }: ZeroEngineQuickSetupCardProps) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';
  const [preset, setPreset] = useState<ZeroEngineQuickPreset>(ZERO_ENGINE_QUICK_PRESETS[0]);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState(ZERO_ENGINE_QUICK_PRESETS[0].defaultModel);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [phase, setPhase] = useState<'idle' | 'testing' | 'saving' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const presetRef = useRef(preset);
  presetRef.current = preset;
  const apiKeyRef = useRef(apiKey);
  apiKeyRef.current = apiKey;
  const modelRef = useRef(model);
  modelRef.current = model;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onEnv = (evt: Event) => {
      const env = (evt as CustomEvent<WsEnvelope>).detail;
      if (!env?.type) return;
      const b = (env.body || {}) as Record<string, unknown>;
      if (env.type === 'engines.test.result' && phaseRef.current === 'testing') {
        if (!b.ok) {
          setPhase('idle');
          setError(String(b.error || pick('连接测试失败，请核对 Key 或检查本机服务是否运行', 'Connection test failed')));
          return;
        }
        const live = Array.isArray(b.models) ? (b.models as unknown[]).map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean) : [];
        const p = presetRef.current;
        const nextModel = p.provider === 'ollama' && live.length > 0 && !live.includes(modelRef.current.trim()) ? live[0] : modelRef.current.trim() || p.defaultModel;
        if (live.length > 0) setDiscoveredModels(live);
        setModel(nextModel);
        setPhase('saving');
        const sent = hostWS.send('engines.upsert', '', '', {
          id: p.slug, displayName: isEn ? p.labelEn : p.labelZh, kind: 'api_openai', provider: p.provider,
          baseUrl: p.baseUrl, model: nextModel, apiKey: apiKeyRef.current.trim(), contextWindow: p.contextWindow,
          accentColor: p.accentColor, enabled: true, enableTools: true,
        });
        if (!sent) {
          setPhase('idle');
          setError(pick('主机连接已断开，请稍后重试', 'Host disconnected'));
        }
      } else if (env.type === 'engines.upsert.result' && phaseRef.current === 'saving') {
        if (b.ok === false) {
          setPhase('idle');
          setError(String(b.error || pick('保存引擎失败', 'Failed to save engine')));
          return;
        }
        setPhase('done');
        setError(null);
        hostWS.send('quota.refresh', '', '', {});
        onEngineActivated?.();
      }
    };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => window.removeEventListener('musedesk:ws-envelope', onEnv);
  }, [isEn, pick, onEngineActivated]);

  const selectPreset = (next: ZeroEngineQuickPreset) => {
    setPreset(next);
    setModel(next.defaultModel);
    setDiscoveredModels([]);
    setError(null);
    if (phase === 'done') setPhase('idle');
  };

  const handleQuickActivate = () => {
    if (!hostOnline || phase === 'testing' || phase === 'saving') return;
    const mv = validateClientModelName(model);
    if (!mv.ok || !mv.value) return setError(pick('请输入有效的模型名称（不能以 - 开头）', 'Enter a valid model name'));
    if (preset.requiresKey && !apiKey.trim()) return setError(pick('请先粘贴 API Key，或切换到「本机 Ollama」免 Key 使用', 'Paste your API key, or switch to Local Ollama'));
    setError(null);
    setPhase('testing');
    const ok = hostWS.send('engines.test', '', '', {
      id: '', displayName: isEn ? preset.labelEn : preset.labelZh, kind: 'api_openai', provider: preset.provider,
      baseUrl: preset.baseUrl, model: mv.value, apiKey: apiKey.trim(),
    });
    if (!ok) {
      setPhase('idle');
      setError(pick('主机当前离线，请确认电脑端节点已启动', 'Host is offline'));
    }
  };

  const modelOptions = mergeAvailableModels(discoveredModels, preset.suggestedModels, model);
  const busy = phase === 'testing' || phase === 'saving';

  return (
    <div data-testid="zero-engine-quick-setup-card" className="mx-auto w-full max-w-[600px] rounded-[26px] border border-[var(--accent)]/35 bg-[var(--surface-solid)] p-5 text-left shadow-[0_20px_50px_-22px_rgba(0,0,0,0.2)] sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent)]">
          <Sparkles size={12} />
          <span>{pick('30 秒接入第一个 AI 引擎 · 零终端命令', '30s Quick Setup · Zero Terminal Commands')}</span>
        </div>
        <button type="button" onClick={onOpenEngines} className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--ink-2)] hover:text-[var(--accent)]">
          <Plug size={12} /><span>{pick('全部引擎设置', 'All Engines')}</span>
        </button>
      </div>

      <h2 className="mt-3 text-[19px] font-bold tracking-tight text-[var(--ink)]">
        {pick('主机已就绪，选一个国产 API 或本机 Ollama 立即开聊', 'Host ready — pick an API or Local Ollama to start')}
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
        {pick('无需海外账号、不经云端中转；密钥以 0600 权限只保存在你的电脑本机，测通即自动启用。', 'No overseas account needed. Keys stay local on your machine (0600) and activate immediately after test.')}
      </p>

      <div className="mt-4 flex flex-wrap gap-1.5" data-testid="zero-engine-preset-list">
        {ZERO_ENGINE_QUICK_PRESETS.map((p) => {
          const active = preset.id === p.id;
          return (
            <button
              key={p.id} type="button" data-testid={`zero-engine-preset-${p.id}`} disabled={busy} onClick={() => selectPreset(p)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                active ? 'bg-[var(--accent)] text-white shadow-xs' : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'
              }`}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: active ? '#fff' : p.accentColor }} />
              <span>{isEn ? p.labelEn : p.labelZh}</span>
              <span className={`text-[10px] ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>{isEn ? p.badgeEn : p.badgeZh}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-4 space-y-2.5">
        {preset.requiresKey ? (
          <div>
            <label className="mb-1 block text-[11.5px] font-semibold text-[var(--ink-2)]">API Key *</label>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} data-testid="zero-engine-apikey-input"
                value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={isEn ? preset.keyHintEn : preset.keyHintZh}
                className="h-10 w-full rounded-xl bg-[var(--fill-2)] pr-10 pl-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
              />
              <button type="button" onClick={() => setShowKey((v) => !v)} aria-label={pick('切换密钥可见性', 'Toggle API key')} className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center text-[var(--ink-2)]">
                {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-xl bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            {isEn ? preset.keyHintEn : preset.keyHintZh}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-[var(--ink-2)]">{pick('模型：', 'Model:')}</span>
          {modelOptions.slice(0, 5).map((m) => (
            <button
              key={m} type="button" disabled={busy} onClick={() => setModel(m)}
              className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium transition ${
                model.trim() === m ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]' : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="mt-3 flex items-start gap-1.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-300">
          <AlertCircle size={14} className="mt-0.5 shrink-0" /><span className="break-words">{error}</span>
        </div>
      )}

      {phase === 'done' && (
        <div className="mt-3 flex items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <Check size={14} /><span>{pick('已测通并启用，正在同步模型状态…', 'Connected & enabled, syncing host…')}</span>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button" data-testid="zero-engine-activate-btn" disabled={!hostOnline || busy} onClick={handleQuickActivate}
          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-xs font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] transition hover:brightness-110 disabled:opacity-45"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          <span>{phase === 'testing' ? pick('测试连接并拉取模型…', 'Testing & fetching models…') : phase === 'saving' ? pick('保存并启用中…', 'Saving & enabling…') : pick('一键测通并启用', 'Test & Enable Now')}</span>
        </button>
        <span className="text-[11px] text-[var(--ink-3)]">{pick('已有 Claude / Codex 终端？登录后自动识别', 'Already use Claude / Codex? Auto-detected once signed in')}</span>
      </div>
    </div>
  );
}
