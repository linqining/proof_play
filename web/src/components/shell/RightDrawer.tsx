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
          res.committedDigestHex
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
    (m) => channel === "Global" || m.channel === channel
  );

  return (
    <aside className="w-full sm:w-[348px] shrink-0 bg-[#121622] border-l border-white/[0.07] h-[calc(100vh-60px)] sticky top-[60px] flex flex-col z-30 fixed sm:sticky right-0">
      {/* Top Switcher: Trollbox vs ZK Proof Inspector */}
      <div className="p-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2 bg-[#0B0D14]/60">
        <div className="grid grid-cols-2 flex-1 bg-[#0B0D14] p-1 rounded-xl border border-white/[0.06]">
          <button
            type="button"
            onClick={() => setRightDrawerTab("chat")}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              rightDrawerTab === "chat"
                ? "bg-[#6E54FF] text-white"
                : "text-[#9AA4BF] hover:text-white"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Trollbox</span>
          </button>
          <button
            type="button"
            onClick={() => setRightDrawerTab("proof")}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              rightDrawerTab === "proof"
                ? "bg-[#12B76A]/20 text-[#12B76A] border border-[#12B76A]/40"
                : "text-[#9AA4BF] hover:text-white"
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#12B76A]" />
            <span>ZK Inspector</span>
          </button>
        </div>
        <button
          type="button"
          onClick={() => setRightDrawerOpen(false)}
          className="p-1.5 rounded-lg text-[#9AA4BF] hover:text-white hover:bg-white/5 cursor-pointer"
          title="Close Drawer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* TAB A: TROLLBOX LIVE CHAT */}
      {rightDrawerTab === "chat" ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 py-2 border-b border-white/[0.05] flex items-center gap-1.5 overflow-x-auto">
            {(["Global", "High Rollers", "Poker", "1000x"] as const).map(
              (ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannel(ch)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                    channel === ch
                      ? "bg-[#1C2336] text-white border border-white/15"
                      : "text-[#636D8A] hover:text-white"
                  }`}
                >
                  {ch}
                </button>
              )
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {filteredMessages.map((msg) => (
              <div
                key={msg.id}
                className="p-2.5 rounded-xl bg-[#161B2A] border border-white/[0.05] space-y-1.5"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-[#6E54FF]/20 text-[#8A73FF] font-mono-num font-bold text-[10px]">
                      VIP {msg.vipTier}
                    </span>
                    <span className="font-mono-num font-semibold text-white/90">
                      {msg.sender}
                    </span>
                  </div>
                  <span className="text-[10px] text-[#636D8A]">
                    {new Date(msg.timestamp).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                <p className="text-xs text-[#C7D0E8] leading-relaxed">
                  {msg.text}
                </p>
                {msg.attachedReceipt ? (
                  <button
                    type="button"
                    onClick={() => inspectReceipt(msg.attachedReceipt!)}
                    className="w-full mt-1 p-2 rounded-lg bg-[#0B0D14] border border-[#12B76A]/35 flex items-center justify-between text-left hover:bg-[#12B76A]/10 transition-colors cursor-pointer"
                  >
                    <div>
                      <div className="text-[11px] font-bold text-white">
                        {msg.attachedReceipt.gameName} ·{" "}
                        {msg.attachedReceipt.multiplier.toFixed(2)}x
                      </div>
                      <div className="text-[10px] font-mono-num text-[#F5A623]">
                        Payout: {msg.attachedReceipt.payoutMon} MON
                      </div>
                    </div>
                    <span className="px-2 py-1 rounded bg-[#12B76A]/15 text-[#12B76A] text-[10px] font-bold flex items-center gap-1">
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
            className="p-3 border-t border-white/[0.07] bg-[#0B0D14]/80 flex items-center gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={`Message #${channel}...`}
              className="flex-1 bg-[#161B2A] border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder-[#636D8A] focus:outline-none focus:border-[#6E54FF]"
            />
            <button
              type="submit"
              className="p-2 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      ) : (
        /* TAB B: IN-BROWSER DUAL-WASM ZK PROOF INSPECTOR */
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
          {!inspectedReceipt ? (
            <div className="text-center py-12 text-xs text-[#9AA4BF]">
              Select any bet, poker hand, or 1000x trade to verify its zero-knowledge proof inside your browser.
            </div>
          ) : (
            <>
              {/* Receipt Summary Header */}
              <div className="p-3.5 rounded-2xl bg-gradient-to-br from-[#1A2032] to-[#131826] border border-[#12B76A]/35 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="px-2 py-0.5 rounded-md bg-[#12B76A]/15 text-[#12B76A] border border-[#12B76A]/30 text-[10px] font-bold flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3" />
                    120-BIT ZK RECEIPT
                  </span>
                  <span className="font-mono-num text-[11px] text-[#9AA4BF]">
                    {inspectedReceipt.id}
                  </span>
                </div>

                <div className="font-display font-bold text-sm text-white">
                  {inspectedReceipt.gameName}
                </div>
                <p className="text-[11px] text-[#9AA4BF] leading-relaxed">
                  {inspectedReceipt.summaryDetail}
                </p>

                <div className="grid grid-cols-3 gap-1.5 pt-1 text-[11px]">
                  <div className="p-2 rounded-lg bg-[#0B0D14]">
                    <div className="text-[#636D8A] text-[10px]">Wager</div>
                    <div className="font-mono-num font-bold text-[#F5A623]">
                      {inspectedReceipt.wagerMon} MON
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#0B0D14]">
                    <div className="text-[#636D8A] text-[10px]">Payout</div>
                    <div className="font-mono-num font-bold text-[#F5A623]">
                      {inspectedReceipt.payoutMon} MON
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#0B0D14]">
                    <div className="text-[#636D8A] text-[10px]">ZK Prove</div>
                    <div className="font-mono-num font-bold text-[#12B76A]">
                      {inspectedReceipt.proveTimeMs} ms
                    </div>
                  </div>
                </div>
              </div>

              {/* 3-Layer Trust Pipeline */}
              <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.07] space-y-2 text-xs">
                <div className="text-[10px] font-bold tracking-wider text-[#636D8A] uppercase">
                  Cryptographic Statement Binding
                </div>
                <div className="space-y-1.5 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-[#9AA4BF]">Engine</span>
                    <span className="font-mono-num text-white">
                      {inspectedReceipt.proofSource === "poker-mental-protocol"
                        ? "poker_protocol + Magnetar RV64IM"
                        : "MagnetarVM GF(2^128) + SHA-256"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#9AA4BF]">ROM Digest</span>
                    <span className="font-mono-num text-white/90">
                      {inspectedReceipt.romDigest.slice(0, 10)}...
                      {inspectedReceipt.romDigest.slice(-6)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#9AA4BF]">Seed Commit (Hidden)</span>
                    <span className="font-mono-num text-[#12B76A]">
                      {inspectedReceipt.committedServerSeedHash.slice(0, 10)}...
                      {inspectedReceipt.committedServerSeedHash.slice(-6)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#9AA4BF]">Client Seed / Nonce</span>
                    <span className="font-mono-num text-white/90">
                      {inspectedReceipt.clientSeed} #{inspectedReceipt.nonce}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#9AA4BF]">SYS_COMMIT Output</span>
                    <span className="font-mono-num text-[#00D4FF]">
                      {inspectedReceipt.publicOutputsDigest.slice(0, 10)}...
                      {inspectedReceipt.publicOutputsDigest.slice(-6)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#9AA4BF]">Monad Checkpoint</span>
                    <span className="font-mono-num text-[#8A73FF] flex items-center gap-1">
                      Epoch #{inspectedReceipt.monadEpochHeight ?? 142}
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
                  className="w-full py-2.5 px-3 rounded-xl bg-[#12B76A] hover:bg-[#15C976] text-[#07130D] font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-[0_0_20px_rgba(18,183,106,0.3)] cursor-pointer disabled:opacity-50"
                >
                  {verifying ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Cpu className="w-4 h-4" />
                  )}
                  <span>
                    {verifying
                      ? "Running magnetar_verifier.wasm..."
                      : "Verify Locally in Browser (275 KiB WASM)"}
                  </span>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={verifying}
                    onClick={() => runBrowserWasmVerify(true)}
                    className="py-2 px-2.5 rounded-xl bg-[#1C2336] hover:bg-[#252E46] border border-[#FF4D6D]/35 text-[11px] font-semibold text-[#FF4D6D] flex items-center justify-center gap-1.5 cursor-pointer"
                    title="Flips 1 bit inside the 524 KiB ZK proof to verify WASM cryptographic soundness"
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
                        inspectedReceipt
                      );
                      setRightDrawerTab("chat");
                    }}
                    className="py-2 px-2.5 rounded-xl bg-[#1C2336] hover:bg-[#252E46] border border-white/10 text-[11px] font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5 text-[#8A73FF]" />
                    <span>Share to Chat</span>
                  </button>
                </div>
              </div>

              {/* Live WASM Execution Output Terminal */}
              {activeResult ? (
                <div
                  className={`p-3 rounded-xl border space-y-2.5 ${
                    activeResult.ok
                      ? "bg-[#12B76A]/[0.09] border-[#12B76A]/40"
                      : "bg-[#FF4D6D]/[0.09] border-[#FF4D6D]/45"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-bold">
                      {activeResult.ok ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-[#12B76A]" />
                          <span className="text-[#12B76A]">
                            {activeResult.dualWasmExecuted
                              ? "DUAL-WASM VERIFIED"
                              : "WASM VERIFIED"}{" "}
                            ({activeResult.verifyTimeMs} ms)
                          </span>
                        </>
                      ) : (
                        <>
                          <ShieldAlert className="w-4 h-4 text-[#FF4D6D]" />
                          <span className="text-[#FF4D6D]">
                            TAMPER REJECTED ({activeResult.verifyTimeMs} ms)
                          </span>
                        </>
                      )}
                    </div>
                    <span className="font-mono-num text-[10px] text-[#9AA4BF]">
                      code={activeResult.statusCode}
                    </span>
                  </div>

                  <div className="text-[11px] font-mono-num text-white/90 bg-[#0B0D14]/80 px-2.5 py-1.5 rounded-lg">
                    {activeResult.statusText}
                  </div>

                  <div className="space-y-1.5">
                    {activeResult.steps.map((st) => (
                      <div
                        key={st.label}
                        className="p-2 rounded-lg bg-[#0B0D14]/70 border border-white/[0.05] text-[11px]"
                      >
                        <div className="flex items-center justify-between font-semibold">
                          <span
                            className={
                              st.passed ? "text-[#12B76A]" : "text-[#FF4D6D]"
                            }
                          >
                            {st.passed ? "✓" : "✕"} {st.label}
                          </span>
                        </div>
                        <div className="text-[10px] text-[#9AA4BF] font-mono-num mt-0.5">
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
  );
}
