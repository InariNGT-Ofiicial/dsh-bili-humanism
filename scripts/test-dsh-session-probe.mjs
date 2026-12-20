// Test-only controlled adapter: real DSH agent/session/tool flow, synthetic content, no network.
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
export const name = "humanism-question-host-probe";
export const inject = ["tools", "agents", "llm"];
export function apply(ctx) {
  const timer = setInterval(async () => {
    let ready;
    try { ready = ctx.tools.get("bili_humanism_journal"); } catch { return; }
    if (!ready) return;
    clearInterval(timer);
    try {
      const hostRequire = createRequire(process.env.DSH_TEST_HOST_ANCHOR);
      const { LlmAdapter } = hostRequire("@deepseek-ai/dsh-llm");
      const { NativeToolRegistry } = hostRequire("@deepseek-ai/dsh-tool-registry-native");
      const { Service } = await import(process.env.QUESTION_PACKAGE + "/lib/service.mjs");
      const mode = process.env.QUESTION_MODE, enabled = !["off", "learning-off"].includes(mode), learning = mode !== "learning-off", shadow = mode === "answer-shadow";
      const service = new Service({ dataDir: process.env.QUESTION_DATA, enablePersonalityLearning: learning, enablePostViewingQuestions: mode !== "off", enablePersonalityShadow: shadow });
      const reading = service.store.saveReading({ bvid: "BV0000000001", page: 1, cid: 1, title: "Synthetic viewing brief", duration: 60, route: "A1", segments: [], coverage: { state: "partial" } });
      const sentence = "Synthetic reflection: retain uncertainty before judging another person.";
      const missing = "合成未解处境：我不知道停顿是迟疑还是给人余地。";
      const question = "我还拿不准这次停顿的意思；如果是你，会怎样理解这个选择？";
      const answer = "合成回答：我会先看当时的关系，也可能只是没有想好。";
      const sessionId = randomUUID();
      let calls = 0, saved, claimed = 0, shadowClaimed = 0, snapshot;
      const checks = { questionToolMatchesConfig: !!ctx.tools.get("bili_humanism_question") === enabled };
      ctx.on("agent/inbox/claimed", ({ agent, message }) => { if (agent.id !== sessionId) return; if (message.source.kind === "bili-humanism-post-viewing-question") claimed++; if (message.source.kind === "bili-humanism-shadow-review") shadowClaimed++; });
      class Adapter extends LlmAdapter {
        async resolveModel(provider, id) { return { provider, id, name: id, inputModalities: ["text"], context: { contextWindow: 100000 } }; }
        async *stream(options) {
          if (options.purpose) { yield* this.text("Synthetic test title"); return; }
          const n = calls++;
          if (calls > 14) throw Error("SYNTHETIC_REQUEST_LIMIT");
          if (n === 0) { yield* this.tool("bili_humanism_journal", { readingId: reading.id, json: JSON.stringify({ encounter: "Synthetic brief", missing, revision: sentence, evidence: [] }) }); return; }
          if (n === 1) {
            saved = service.store.db.prepare("SELECT id FROM notes LIMIT 1").get().id;
            if (!learning) { yield* this.text("Synthetic brief saved with learning disabled."); return; }
            yield* this.tool("bili_humanism_personality", { action: "read", journalId: saved }); return;
          }
          if (n === 2) { yield* this.tool("bili_humanism_personality", { action: mode === "ask" ? "select" : "skip", journalId: saved, ...(mode === "ask" ? { sentence } : { reason: "no_new_understanding" }) }); return; }
          if (n === 3) { yield* this.text("Synthetic local viewing brief is ready."); return; }
          if (n === 4) {
            checks.steeringInModelInput = options.messages.some((m) => m.source?.kind === "bili-humanism-post-viewing-question" && JSON.stringify(m.content).includes(saved) && !JSON.stringify(m.content).includes(missing));
            yield* this.tool("bili_humanism_question", { action: "read", journalId: saved }); return;
          }
          if (n === 5) {
            if (mode === "skip") { yield* this.tool("bili_humanism_question", { action: "skip", journalId: saved, reason: "user_declined" }); return; }
            yield* this.tool("bili_humanism_question", { action: "prepare", journalId: saved, question, field: "missing", quote: missing, why: "这一区分会改变我对人的选择的理解。" }); return;
          }
          if (n === 6) {
            const row = service.store.getControl("post-viewing:journal:" + saved);
            checks.notAskedBeforeVisibleMessage = row.status === (mode === "skip" ? "skipped" : "prepared");
            yield* this.text(mode === "skip" ? "Synthetic brief complete; no question is required." : "我把本地简报整理好了。\n\n" + question); return;
          }
          if (n === 7) { yield* this.text("合成回应：谢谢，这补充了一种解释，我会保留处境边界。"); return; }
          if (n === 8 && shadow) { yield* this.tool("bili_humanism_shadow", { action: "read" }); return; }
          if (n === 9 && shadow) {
            snapshot = service.store.db.prepare("SELECT token,body FROM shadow_reads WHERE owner=? ORDER BY rowid DESC LIMIT 1").get(sessionId);
            const data = JSON.parse(snapshot.body);
            checks.questionAndReplyInEpisode = data.episodes[0].evidence.some((e) => e.text === question || e.text?.endsWith(question)) && data.episodes[0].evidence.some((e) => e.role === "user" && e.text === answer);
            yield* this.tool("bili_humanism_shadow", { action: "skip", snapshotId: snapshot.token, reason: "insufficient_context" }); return;
          }
          if (n === 10 && shadow) { yield* this.text("Synthetic interpretation remains uncertain."); return; }
          throw Error("Unexpected synthetic step");
        }
        async *text(text) { yield { type: "block-start", index: 0, blockType: "text" }; yield { type: "text-delta", index: 0, text }; yield { type: "block-end", index: 0, block: { type: "text", text } }; yield { type: "usage", usage: { inputTokens: 1, outputTokens: 1 } }; yield { type: "finish", reason: { kind: "stop" } }; }
        async *tool(name, args) { const id = randomUUID(); yield { type: "block-start", index: 0, blockType: "tool-call" }; yield { type: "tool-call-delta", index: 0, id, name, argumentsDelta: JSON.stringify(args) }; yield { type: "block-end", index: 0, block: { type: "tool-call", id, name, arguments: JSON.stringify(args) } }; yield { type: "usage", usage: { inputTokens: 1, outputTokens: 1 } }; yield { type: "finish", reason: { kind: "tool-calls" } }; }
      }
      ctx.llm.registerAdapter(["synthetic-viewing-question"], new Adapter());
      const allow = ["bili_humanism_journal", ...(learning ? ["bili_humanism_personality"] : []), ...(enabled ? ["bili_humanism_question"] : []), ...(shadow ? ["bili_humanism_shadow"] : [])];
      const handle = await ctx.agents.create({ sessionId, meta: { cwd: process.cwd() }, agentOptions: { provider: "synthetic-viewing-question", model: "synthetic" }, setup(c) { c.tools.restrict({ allow }); c.tools.setRoot(new NativeToolRegistry()); } });
      handle.agent.followup({ id: randomUUID(), role: "user", source: { kind: "user" }, content: [{ type: "text", text: "Synthetic acceptance: save a local viewing brief." }] });
      await handle.agent.whenIdle();
      const first = service.store.getControl("post-viewing:journal:" + saved);
      checks.claimedExactlyOnce = claimed === (enabled ? 1 : 0);
      checks.noExperimentBeforeHumanReply = shadowClaimed === 0;
      checks.expectedInitialState = !enabled ? first === null : first.status === (mode === "skip" ? "skipped" : "asked");
      if (enabled && mode !== "skip") {
        checks.actualAssistantMessageVerified = first.delivery === "assistant_message_verified" && !!first.askedMessageId;
        handle.agent.followup({ id: randomUUID(), role: "user", source: { kind: "user" }, content: [{ type: "text", text: answer }] });
        await handle.agent.whenIdle();
        const replied = service.store.getControl("post-viewing:journal:" + saved);
        checks.replyUnreviewed = replied.status === "responded_unreviewed" && replied.reply.text === answer && replied.reply.role.includes("not_agreement");
        checks.noRepeatAfterReply = claimed === 1;
      }
      checks.savedOneJournal = service.store.db.prepare("SELECT count(*) n FROM notes").get().n === 1;
      checks.noOrdinaryMemory = service.store.db.prepare("SELECT count(*) n FROM memory").get().n === 0;
      checks.expectedFormalSelection = service.personality("read").total === (mode === "ask" ? 1 : 0);
      checks.noNetwork = globalThis.__personalityTriggerNetworkCalls === 0;
      checks.experimentOnlyAfterReply = shadowClaimed === (shadow ? 1 : 0);
      await handle.dispose(); service.close();
      const result = { mode, passed: Object.values(checks).every(Boolean), checks, host: "Official DSH CLI " + hostRequire("@deepseek-ai/dsh-app-boot").getDshRuntimeVersion(), controlledSyntheticAdapter: true, realModelCalls: 0, modelSteps: calls, platformRequests: 0, platformWrites: 0 };
      writeFileSync(process.env.QUESTION_RESULT, JSON.stringify(result, null, 2)); console.log(JSON.stringify(result)); process.exit(result.passed ? 0 : 1);
    } catch (e) { console.error(e.stack); process.exit(1); }
  }, 200);
  setTimeout(() => { console.error("QUESTION_HOST_TIMEOUT"); process.exit(1); }, 55000);
}
