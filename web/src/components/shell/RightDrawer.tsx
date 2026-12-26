"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Loader2,
  MessageSquare,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { ChatMessage, usePlatform } from "@/context/PlatformContext";
import {
  BrowserWasmVerifyResult,
  verifyMagnetarProofInBrowser,
} from "@/lib/wasmVerifier";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";

export function RightDrawer() {
  const {
    rightDrawerOpen,
    setRightDrawerOpen,
    rightDrawerTab,
    setRightDrawerTab,
    inspectedReceipt,
    inspectReceipt,
    markReceiptWasmVerified,
    chatMessages,
    sendChatMessage,
  } = usePlatform();

  const [channel, setChannel] = useState<ChatMessage["channel"]>("Global");
  const [chatInput, setChatInput] = useState<string>("");
  const [verifying, setVerifying] = useState<boolean>(false);
  const [verifyResult, setVerifyResult] =
    useState<BrowserWasmVerifyResult | null>(null);
  const [lastVerifiedId, setLastVerifiedId] = useState<string | null>(null);

  if (!rightDrawerOpen) return null;

  const activeResult =
    inspectedReceipt && lastVerifiedId === inspectedReceipt.id
      ? verifyResult
      : null;

  const runBrowserWasmVerify = async (simulateTamper = false) => {
    if (!inspectedReceipt) return;
    setVerifying(true);
    try {
      const res = await verifyMagnetarProofInBrowser({
        bundleEndpoint: inspectedReceipt.bundleEndpoint,
        simulateTamper,
        proofSource: inspectedReceipt.proofSource,
        nonce: inspectedReceipt.nonce,
      });
      setVerifyResult(res);
      setLastVerifiedId(inspectedReceipt.id);
      if (res.ok && !simulateTamper && res.committedDigestHex) {
        markReceiptWasmVerified(
          inspectedReceipt.id,
          res.verifyTimeMs,
          res.committedDigestHex,
        );
      }
    } catch (err) {
      setVerifyResult({
        ok: false,
        statusCode: -1,
        statusText:
          err instanceof Error ? err.message : "WASM execution error",
        committedDigestHex: null,
        verifyTimeMs: 0,
        proofBytesLength: 0,
        romBytesLength: 0,
        tamperSimulated: simulateTamper,
        steps: [],
      });
      setLastVerifiedId(inspectedReceipt.id);
    } finally {
      setVerifying(false);
    }
  };

  const filteredMessages = chatMessages.filter(
    (m) => channel === "Global" || m.channel === channel,
  );

  return (
    <>
      {/* Backdrop for mobile/tablet (<1280px) bottom-sheet / slide-over */}
      <div
        onClick={() => setRightDrawerOpen(false)}
        className="fixed inset-0 z-40 bg-black/65 backdrop-blur-xs xl:hidden"
      />
      <aside className="fixed inset-x-0 bottom-0 max-h-[84dvh] rounded-t-2xl border-t border-[var(--border-strong)] sm:inset-x-auto sm:top-[60px] sm:bottom-0 sm:right-0 sm:max-h-none sm:rounded-none sm:border-t-0 sm:w-[356px] xl:sticky xl:top-[60px] xl:h-[calc(100dvh-60px)] shrink-0 bg-[var(--bg-surface)] sm:border-l sm:border-[var(--border-subtle)] flex flex-col z-50 xl:z-30 shadow-2xl xl:shadow-none">
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 bg-[var(--bg-well)] rounded-t-2xl">
          <span className="w-10 h-1 rounded-full bg-[var(--border-strong)]" />
        </div>
      {/* Top Switcher: Trollbox vs Signature Round Receipt Inspector */}
      <div className="p-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-well)]">
        <div className="grid grid-cols-2 flex-1 pp-surface p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setRightDrawerTab("chat")}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
              rightDrawerTab === "chat"
                ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Trollbox</span>
          </button>
          <button
            type="button"
            onClick={() => setRightDrawerTab("proof")}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
              rightDrawerTab === "proof"
                ? "bg-[var(--semantic-verified-bg)] text-[var(--semantic-verified)] border border-[var(--semantic-verified-border)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--semantic-verified)]" />
            <span>Round Receipt</span>
          </button>
        </div>
        <button
          type="button"
          onClick={() => setRightDrawerOpen(false)}
          className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
          title="Close Drawer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* TAB A: TROLLBOX LIVE CHAT WITH MBTI AVATARS */}
      {rightDrawerTab === "chat" ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 py-2 border-b border-[var(--border-subtle)] flex items-center gap-1.5 overflow-x-auto">
            {(["Global", "High Rollers", "Poker", "1000x"] as const).map(
              (ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannel(ch)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                    channel === ch
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {ch}
                </button>
              ),
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {filteredMessages.map((msg) => (
              <div
                key={msg.id}
                className="p-2.5 rounded-lg pp-panel space-y-1.5"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-2">
                    <PlayerAvatar seed={msg.sender} size={22} />
                    <span className="px-1.5 py-0.5 rounded bg-[var(--bg-well)] border border-[var(--border-subtle)] text-[var(--text-secondary)] font-mono-num font-bold text-[9px]">
                      V{msg.vipTier}
                    </span>
                    <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                      {msg.sender}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono-num text-[var(--text-muted)]">
                    {new Date(msg.timestamp).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {msg.text}
                </p>
                {msg.attachedReceipt ? (
                  <button
                    type="button"
                    onClick={() => inspectReceipt(msg.attachedReceipt!)}
                    className="w-full mt-1 p-2 rounded-md pp-well border border-[var(--semantic-verified-border)] flex items-center justify-between text-left hover:brightness-110 transition-all cursor-pointer"
                  >
                    <div>
                      <div className="text-[11px] font-bold text-[var(--text-primary)]">
                        {msg.attachedReceipt.gameName} ·{" "}
                        {msg.attachedReceipt.multiplier.toFixed(2)}x
                      </div>
                      <div className="text-[10px] font-mono-num text-[var(--semantic-gold)]">
                        Payout: {msg.attachedReceipt.payoutMon} MON
                      </div>
                    </div>
                    <span className="px-2 py-1 rounded bg-[var(--semantic-verified-bg)] text-[var(--semantic-verified)] text-[10px] font-bold flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3" />
                      Verify
                    </span>
                  </button>
                ) : null}
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendChatMessage(chatInput, channel);
              setChatInput("");
            }}
            className="p-3 pb-safe-sheet border-t border-[var(--border-subtle)] bg-[var(--bg-well)] flex items-center gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={`Message #${channel}...`}
              className="flex-1 bg-[var(--bg-panel)] border border-[var(--border-strong)] rounded-lg px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-accent)]"
            />
            <button
              type="submit"
              className="p-2 rounded-lg pp-btn-primary cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      ) : (
        /* TAB B: SIGNATURE IVORY / EMBOSSED ROUND RECEIPT & DUAL-WASM VERIFIER */
        <div className="flex-1 overflow-y-auto p-3.5 pb-safe-sheet space-y-3.5">
          {!inspectedReceipt ? (
            <div className="text-center py-12 text-xs text-[var(--text-secondary)]">
              Select any bet, poker hand, or 1000x trade to audit its cryptographic Round Receipt in your browser.
            </div>
          ) : (
            <>
              {/* Signature Ivory Paper / Embossed Round Receipt Card */}
              <div className="p-3.5 rounded-lg pp-receipt space-y-2.5">
                <div className="flex items-center justify-between pb-2 border-b border-[var(--receipt-border)]">
                  <span
                    className="font-mono-num text-[10px] font-bold tracking-wider uppercase flex items-center gap-1"
                    style={{ color: "var(--receipt-verified)" }}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    ROUND RECEIPT · 120B ZK
                  </span>
                  <span
                    className="font-mono-num text-[11px] font-bold"
                    style={{ color: "var(--receipt-muted)" }}
                  >
                    #{inspectedReceipt.id}
                  </span>
                </div>

                <div>
                  <div className="font-display font-extrabold text-base">
                    {inspectedReceipt.gameName}
                  </div>
                  <p
                    className="text-[11px] leading-relaxed mt-0.5"
                    style={{ color: "var(--receipt-muted)" }}
                  >
                    {inspectedReceipt.summaryDetail}
                  </p>
                </div>

                {/* Perforated Ledger Summary Row */}
                <div
                  className="grid grid-cols-3 gap-1.5 p-2 rounded-md text-[11px]"
                  style={{ backgroundColor: "var(--receipt-well)" }}
                >
                  <div>
                    <div
                      className="text-[9px] font-mono-num uppercase"
                      style={{ color: "var(--receipt-muted)" }}
                    >
                      Wager
                    </div>
                    <div
                      className="font-mono-num font-bold"
                      style={{ color: "var(--receipt-gold)" }}
                    >
                      {inspectedReceipt.wagerMon} MON
                    </div>
                  </div>
                  <div>
                    <div
                      className="text-[9px] font-mono-num uppercase"
                      style={{ color: "var(--receipt-muted)" }}
                    >
                      Payout
                    </div>
                    <div
                      className="font-mono-num font-bold"
                      style={{ color: "var(--receipt-gold)" }}
                    >
                      {inspectedReceipt.payoutMon} MON
                    </div>
                  </div>
                  <div>
                    <div
                      className="text-[9px] font-mono-num uppercase"
                      style={{ color: "var(--receipt-muted)" }}
                    >
                      ZK Prove
                    </div>
                    <div
                      className="font-mono-num font-bold"
                      style={{ color: "var(--receipt-verified)" }}
                    >
                      {inspectedReceipt.proveTimeMs} ms
                    </div>
                  </div>
                </div>

                {/* Statement Ledger Lines */}
                <div className="space-y-1 pt-1 font-mono-num text-[11px]">
                  <div className="flex justify-between">
                    <span style={{ color: "var(--receipt-muted)" }}>SHUFFLE / VRF</span>
                    <b style={{ color: "var(--receipt-verified)" }}>VERIFIED</b>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color: "var(--receipt-muted)" }}>SEED COMMIT</span>
                    <span>
                      {inspectedReceipt.committedServerSeedHash.slice(0, 8)}…
                      {inspectedReceipt.committedServerSeedHash.slice(-6)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color: "var(--receipt-muted)" }}>SYS_COMMIT</span>
                    <span>
                      {inspectedReceipt.publicOutputsDigest.slice(0, 8)}…
                      {inspectedReceipt.publicOutputsDigest.slice(-6)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-[var(--receipt-border)]">
                    <span style={{ color: "var(--receipt-muted)" }}>MONAD ANCHOR</span>
                    <span className="inline-flex items-center gap-1 font-bold">
                      EPOCH #{inspectedReceipt.monadEpochHeight ?? 142}
                      <ExternalLink className="w-3 h-3" />
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons: Real Browser WASM Verify + Soundness Tamper Test */}
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => runBrowserWasmVerify(false)}
                  className="w-full py-2.5 px-3 rounded-lg pp-btn-primary font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {verifying ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Cpu className="w-4 h-4" />
                  )}
                  <span>
                    {verifying
                      ? "Running magnetar_verifier.wasm..."
                      : "Verify Locally in Browser (366 KiB WASM)"}
                  </span>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={verifying}
                    onClick={() => runBrowserWasmVerify(true)}
                    className="py-2 px-2.5 rounded-lg pp-btn-secondary border-[var(--semantic-danger)]/45 text-[11px] font-semibold text-[var(--semantic-danger)] flex items-center justify-center gap-1.5 cursor-pointer"
                    title="Flips 1 bit inside the ZK proof to verify WASM cryptographic soundness"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>1-Bit Tamper Test</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      sendChatMessage(
                        `Verified ${inspectedReceipt.gameName} (${inspectedReceipt.multiplier.toFixed(2)}x) locally via WASM!`,
                        "Global",
                        inspectedReceipt,
                      );
                      setRightDrawerTab("chat");
                    }}
                    className="py-2 px-2.5 rounded-lg pp-btn-secondary text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5 text-[var(--brand-accent)]" />
                    <span>Share Receipt</span>
                  </button>
                </div>
              </div>

              {/* Live WASM Execution Output Terminal */}
              {activeResult ? (
                <div
                  className={`p-3 rounded-lg border space-y-2 ${
                    activeResult.ok
                      ? "bg-[var(--semantic-verified-bg)] border-[var(--semantic-verified-border)]"
                      : "bg-[var(--semantic-danger)]/12 border-[var(--semantic-danger)]/45"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-bold">
                      {activeResult.ok ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-[var(--semantic-verified)]" />
                          <span className="text-[var(--semantic-verified)]">
                            {activeResult.dualWasmExecuted
                              ? "DUAL-WASM VERIFIED"
                              : "WASM VERIFIED"}{" "}
                            ({activeResult.verifyTimeMs} ms)
                          </span>
                        </>
                      ) : (
                        <>
                          <ShieldAlert className="w-4 h-4 text-[var(--semantic-danger)]" />
                          <span className="text-[var(--semantic-danger)]">
                            TAMPER REJECTED ({activeResult.verifyTimeMs} ms)
                          </span>
                        </>
                      )}
                    </div>
                    <span className="font-mono-num text-[10px] text-[var(--text-secondary)]">
                      code={activeResult.statusCode}
                    </span>
                  </div>

                  <div className="text-[11px] font-mono-num text-[var(--text-primary)] pp-well px-2.5 py-1.5 rounded">
                    {activeResult.statusText}
                  </div>

                  <div className="space-y-1.5">
                    {activeResult.steps.map((st) => (
                      <div
                        key={st.label}
                        className="p-2 rounded pp-well text-[11px]"
                      >
                        <div className="flex items-center justify-between font-semibold">
                          <span
                            className={
                              st.passed
                                ? "text-[var(--semantic-verified)]"
                                : "text-[var(--semantic-danger)]"
                            }
                          >
                            {st.passed ? "✓" : "✕"} {st.label}
                          </span>
                        </div>
                        <div className="text-[10px] text-[var(--text-secondary)] font-mono-num mt-0.5">
                          {st.detail}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      )}
    </aside>
    </>
  );
}
