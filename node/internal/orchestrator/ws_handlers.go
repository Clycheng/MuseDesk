package orchestrator

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func isMemberOrigin(env protocol.Envelope) bool {
	mOrigin, _ := env.Body["memberOrigin"].(bool)
	return mOrigin || protocol.ParseTeamActor(env.Body).IsMember()
}

func resolveEnvelopeThreadID(env protocol.Envelope) string {
	if env.ThreadID != "" {
		return env.ThreadID
	}
	tid, _ := env.Body["threadId"].(string)
	return tid
}

// HandleIncoming dispatches a command envelope received from the cloud relay.
func (o *Orchestrator) HandleIncoming(ctx context.Context, raw []byte) {
	var env protocol.Envelope
	if err := json.Unmarshal(raw, &env); err != nil {
		return
	}
	actor := protocol.ParseTeamActor(env.Body)
	if env.Type == "tenant.revoke" {
		o.handleTenantRevoke(env, actor)
		return
	}
	if actor.IsIsolatedTenant() {
		o.routeIsolatedTenantEnvelope(ctx, env, actor)
		return
	}
	if actor.IsMember() {
		o.handleIncomingMemberEnvelope(ctx, env, actor)
		return
	}
	o.dispatchOwnerEnvelope(ctx, env)
}

func (o *Orchestrator) dispatchOwnerEnvelope(ctx context.Context, env protocol.Envelope) {
	handlers := []func() bool{
		func() bool { return o.handleIncomingCore(ctx, env) },
		func() bool { return o.handleIncomingRuntime(ctx, env) },
		func() bool { return o.handleIncomingAutonomousOrg(ctx, env) },
		func() bool { return o.handleIncomingAgent(ctx, env) },
		func() bool { return o.handleIncomingGroupAndWorkflow(ctx, env) },
		func() bool { return o.handleIncomingWorkspaceAndSkills(ctx, env) },
		func() bool { return o.handleIncomingArchiveAndDocs(ctx, env) },
		func() bool { return o.handleIncomingFS(env) },
		func() bool { return o.handleIncomingChannelsAndSchedules(ctx, env) },
		func() bool { return o.handleIncomingAccountsAndEngines(ctx, env) },
		func() bool { return o.handleIncomingSyncAndMemory(ctx, env) },
		func() bool { return o.handleIncomingMaintenance(ctx, env) },
		func() bool { return o.handleIncomingEvolution(ctx, env) },
	}
	for _, fn := range handlers {
		if fn() {
			return
		}
	}
}

func (o *Orchestrator) handleCoreQueueAndTurn(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "thread.send", "message.send", "group.message.send":
		text, _ := env.Body["text"].(string)
		tid := resolveEnvelopeThreadID(env)
		opts := parseSendOptions(env.Body)
		applyOwnerActorToSendOptions(&opts, protocol.ParseTeamActor(env.Body))
		if tid != "" && (strings.TrimSpace(text) != "" || len(opts.Attachments) > 0) {
			o.EnqueueUserMessage(ctx, tid, text, opts)
		}
	case "queue.remove":
		mid, _ := env.Body["messageId"].(string)
		o.RemoveQueuedMessage(resolveEnvelopeThreadID(env), mid)
	case "queue.clear":
		o.ClearThreadQueue(resolveEnvelopeThreadID(env))
	case "queue.steerNow":
		if tid := resolveEnvelopeThreadID(env); tid != "" {
			o.spawnBG(func() {
				runCtx, cancel := o.withBaseContext(ctx)
				defer cancel()
				o.SteerThreadNow(runCtx, tid)
			})
		}
	case "permission.answer":
		reqID, _ := env.Body["requestId"].(string)
		allow, _ := env.Body["allow"].(bool)
		trustTarget, _ := env.Body["trustTarget"].(bool)
		_ = o.AnswerPermissionWithOptions(ctx, reqID, allow, trustTarget)
	case "thread.clear":
		_ = o.ClearThread(ctx, resolveEnvelopeThreadID(env))
	case "turn.interrupt":
		if tid := resolveEnvelopeThreadID(env); tid != "" {
			o.spawnBG(func() {
				runCtx, cancel := o.withBaseContext(ctx)
				defer cancel()
				o.HandleRuntimeStop(runCtx, tid)
			})
		}
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleIncomingCore(ctx context.Context, env protocol.Envelope) bool {
	targetClientID := resolveActorClientID(env)
	switch env.Type {
	case "host.sync":
		o.handleSyncWithCapabilitiesForClient(ctx, parseSyncCapabilities(env.Body), targetClientID)
	case "thread.messages.fetch":
		o.spawnBG(func() { o.handleThreadMessagesFetchTargeted(env, targetClientID) })
	case "message.steps.fetch":
		o.spawnBG(func() { o.handleMessageStepsFetchTargeted(env, targetClientID) })
	case "message.body.fetch":
		o.spawnBG(func() { o.handleMessageBodyFetchTargeted(env, targetClientID) })
	case "thread.mark_read":
		o.handleThreadMarkRead(env)
	case "host.diagnostics":
		reqID, _ := env.Body["requestId"].(string)
		go o.handleHostDiagnostics(reqID)
	case "node.upgrade":
		// Security: deliberately ignore any fields in env.Body (never trust client-supplied URLs/hashes).
		go o.HandleNodeUpgrade(ctx)
	case "quota.refresh":
		go o.RefreshQuotas(ctx, true)
	default:
		return o.handleCoreQueueAndTurn(ctx, env)
	}
	return true
}
