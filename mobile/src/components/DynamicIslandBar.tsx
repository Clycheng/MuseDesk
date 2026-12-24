import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { ENGINES, quotaRingColor, remainingPct, type Agent, type Host, type WsConnectionStatus } from '@musedesk/core';

function MiniRing({ pct, color, size = 18, stroke = 2.6 }: { pct: number; color: string; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = c - (Math.max(0, Math.min(100, pct)) / 100) * c;
  return (
    <Svg width={size} height={size}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,0.18)" strokeWidth={stroke} fill="none" />
      <Circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke={color}
        strokeWidth={stroke}
        strokeDasharray={`${c} ${c}`}
        strokeDashoffset={dash}
        strokeLinecap="round"
        fill="none"
        rotation={-90}
        origin={`${size / 2}, ${size / 2}`}
      />
    </Svg>
  );
}

export function DynamicIslandBar({
  host,
  agents,
  wsStatus,
  probing,
  toast,
  onRefresh,
}: {
  host: Host | null;
  agents: Agent[];
  wsStatus: WsConnectionStatus;
  probing: boolean;
  toast: string | null;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);

  const working = host ? agents.filter((a) => a.hostId === host.id && a.status === 'working') : [];
  const waiting = host ? agents.find((a) => a.hostId === host.id && a.status === 'waiting') : undefined;

  const statusText = toast
    ? toast
    : !host
      ? '等待接入主机'
      : wsStatus === 'connecting' || wsStatus === 'reconnecting'
        ? '正在连接主机…'
        : host.status !== 'online'
          ? `${host.name} 离线`
          : probing
            ? '正在检测终端…'
            : waiting
              ? `${waiting.name} 等你审批`
              : working.length > 0
                ? `${working[0].name} 正在干活`
                : `${host.name} 在线`;

  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={styles.pill}>
        <View
          style={[
            styles.dot,
            {
              backgroundColor:
                host?.status === 'online' ? (waiting ? '#ff9f0a' : '#30d158') : '#8e8e93',
            },
          ]}
        />
        <Text numberOfLines={1} style={styles.pillText}>
          {statusText}
        </Text>
        {host && (
          <View style={styles.ringRow}>
            {ENGINES.map((e) => {
              const logged = Boolean(host.engines[e]?.logged);
              const rem = logged ? remainingPct(host.usage[e].used) : 0;
              return (
                <MiniRing
                  key={e}
                  pct={rem}
                  color={quotaRingColor(e, logged, host.usage[e].used)}
                />
              );
            })}
          </View>
        )}
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>AI 实时剩余额度</Text>
              <Text style={styles.sheetSub}>
                {host ? `${host.name} · ${host.status === 'online' ? '在线' : '离线'}` : '未连接'}
              </Text>
            </View>

            {host &&
              ENGINES.map((e) => {
                const logged = Boolean(host.engines[e]?.logged);
                const u = host.usage[e];
                const rem = logged ? remainingPct(u.used) : 0;
                const color = quotaRingColor(e, logged, u.used);
                return (
                  <View key={e} style={styles.engineRow}>
                    <View style={styles.bigRingWrap}>
                      <MiniRing pct={rem} color={color} size={44} stroke={4.2} />
                      {logged && <Text style={styles.ringPct}>{rem}%</Text>}
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={styles.engineName}>{e}</Text>
                        <Text style={styles.enginePlan}>{logged ? u.plan : '未登录'}</Text>
                        {logged && rem <= 20 && <Text style={styles.lowBadge}>余量低</Text>}
                      </View>
                      <Text style={styles.engineDetail} numberOfLines={2}>
                        {logged ? u.detail || `剩余 ${rem}%` : '未在这台主机检测到 CLI 登录态'}
                      </Text>
                    </View>
                    {logged && (
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={styles.todayNum}>{u.today}</Text>
                        <Text style={styles.todayLabel}>今日回复</Text>
                      </View>
                    )}
                  </View>
                );
              })}

            <View style={styles.sheetFooter}>
              <Text style={styles.footHint}>圆环表示剩余可用额度 · 直读本机客户端</Text>
              <Pressable onPress={onRefresh} style={styles.refreshBtn}>
                <Text style={styles.refreshText}>{probing ? '检测中…' : '刷新额度'}</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: '#0c0d12',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    gap: 8,
    maxWidth: '92%',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  pillText: { color: '#fff', fontSize: 13, fontWeight: '600', flexShrink: 1 },
  ringRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginLeft: 4 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-start',
    paddingTop: 72,
    paddingHorizontal: 16,
  },
  sheet: {
    backgroundColor: '#111218',
    borderRadius: 28,
    padding: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 },
  sheetTitle: { color: '#fff', fontSize: 16, fontWeight: '700' },
  sheetSub: { color: 'rgba(255,255,255,0.55)', fontSize: 12 },
  engineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.12)',
  },
  bigRingWrap: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  ringPct: { position: 'absolute', color: '#fff', fontSize: 11, fontWeight: '700' },
  engineName: { color: '#fff', fontSize: 15, fontWeight: '600' },
  enginePlan: { color: 'rgba(255,255,255,0.55)', fontSize: 12 },
  lowBadge: {
    backgroundColor: 'rgba(255,159,10,0.22)',
    color: '#ff9f0a',
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  engineDetail: { color: 'rgba(255,255,255,0.62)', fontSize: 12, marginTop: 2 },
  todayNum: { color: '#fff', fontSize: 16, fontWeight: '700' },
  todayLabel: { color: 'rgba(255,255,255,0.45)', fontSize: 10 },
  sheetFooter: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.12)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  footHint: { color: 'rgba(255,255,255,0.45)', fontSize: 11, flex: 1 },
  refreshBtn: { paddingHorizontal: 10, paddingVertical: 4 },
  refreshText: { color: '#38bdf8', fontSize: 12, fontWeight: '600' },
});
