"use client";

import React, { useState } from "react";
import { ShieldCheck, Spade } from "lucide-react";
import { PlayingCard } from "@/components/ui/PlayingCard";
import { usePlatform } from "@/context/PlatformContext";
import { hmacSha256Bytes, ProofReceipt } from "@/lib/cryptoEngine";

const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const SUITS = ["♠", "♥", "♦", "♣"];
const DECK = RANKS.flatMap((r) => SUITS.map((s) => `${r}${s}`));

function handTotal(cards: string[]): number {
  let sum = 0;
  let aces = 0;
  for (const c of cards) {
    const r = c.slice(0, -1);
    if (r === "A") {
      sum += 11;
      aces += 1;
    } else if (["K", "Q", "J", "10"].includes(r)) {
      sum += 10;
    } else {
      sum += Number(r);
    }
  }
  while (sum > 21 && aces > 0) {
    sum -= 10;
    aces -= 1;
  }
  return sum;
}

export default function BlackjackPage() {
  const {
    balanceMon,
    activeServerSeed,
    clientSeed,
    consumeNonce,
    recordGameSettlement,
    inspectReceipt,
  } = usePlatform();

  const [wager, setWager] = useState<string>("20");
  const [shoe, setShoe] = useState<string[]>(DECK);
  const [cursor, setCursor] = useState<number>(4);
  const [playerCards, setPlayerCards] = useState<string[]>(["A♠", "9♦"]);
  const [dealerCards, setDealerCards] = useState<string[]>(["K♣", "7♥"]);
  const [phase, setPhase] = useState<"idle" | "playing" | "settled">("idle");
  const [activeBet, setActiveBet] = useState<number>(20);
  const [roundNonce, setRoundNonce] = useState<number>(0);
  const [statusBanner, setStatusBanner] = useState<string>(
    "Encrypted 52-card shoe ready · Deal to begin"
  );
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);

  const startDeal = async () => {
    const bet = Number(wager);
    if (!Number.isFinite(bet) || bet <= 0 || bet > balanceMon) return;
    const n = consumeNonce();
    const shuffled = [...DECK];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const h = await hmacSha256Bytes(
        activeServerSeed,
        `blackjack:${clientSeed}:${n}:${i}`
      );
      const j = ((h[0] << 8) | h[1]) % (i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const p = [shuffled[0], shuffled[2]];
    const d = [shuffled[1], shuffled[3]];
    setShoe(shuffled);
    setCursor(4);
    setPlayerCards(p);
    setDealerCards(d);
    setActiveBet(bet);
    setRoundNonce(n);

    if (handTotal(p) === 21) {
      setPhase("settled");
      const payout = Number((bet * 2.5).toFixed(2));
      setStatusBanner(`NATURAL BLACKJACK! Won ${payout} MON (2.5x)`);
      const receipt = await recordGameSettlement({
        domain: "cards",
        gameKey: "blackjack",
        gameName: "ZK Blackjack 21",
        wagerMon: bet,
        payoutMon: payout,
        multiplier: 2.5,
        usedNonce: n,
        proofSource: "poker-mental-protocol",
        summaryDetail: `Natural Blackjack (${p.join(" ")}) -> 2.5x Payout`,
      });
      setLastReceipt(receipt);
    } else {
      setPhase("playing");
      setStatusBanner("Your action: Hit or Stand");
    }
  };

  const hitCard = async () => {
    if (phase !== "playing") return;
    const nextCard = shoe[cursor];
    const nextPlayer = [...playerCards, nextCard];
    setPlayerCards(nextPlayer);
    setCursor((c) => c + 1);

    const total = handTotal(nextPlayer);
    if (total > 21) {
      setPhase("settled");
      setStatusBanner(`Busted with ${total}!`);
      const receipt = await recordGameSettlement({
        domain: "cards",
        gameKey: "blackjack",
        gameName: "ZK Blackjack 21",
        wagerMon: activeBet,
        payoutMon: 0,
        multiplier: 0,
        usedNonce: roundNonce,
        proofSource: "poker-mental-protocol",
        summaryDetail: `Player busted (${nextPlayer.join(" ")} = ${total})`,
      });
      setLastReceipt(receipt);
    }
  };

  const standHand = async () => {
    if (phase !== "playing") return;
    const d = [...dealerCards];
    let c = cursor;
    while (handTotal(d) < 17 && c < shoe.length) {
      d.push(shoe[c]);
      c += 1;
    }
    setDealerCards(d);
    setCursor(c);
    setPhase("settled");

    const pScore = handTotal(playerCards);
    const dScore = handTotal(d);
    let mult = 0;
    let outcome = "";
    if (dScore > 21 || pScore > dScore) {
      mult = 2.0;
      outcome = `Player ${pScore} beats Dealer ${dScore} (2.00x)`;
    } else if (pScore === dScore) {
      mult = 1.0;
      outcome = `Push @ ${pScore} (1.00x Refund)`;
    } else {
      mult = 0;
      outcome = `Dealer ${dScore} beats Player ${pScore}`;
    }

    setStatusBanner(outcome);
    const receipt = await recordGameSettlement({
      domain: "cards",
      gameKey: "blackjack",
      gameName: "ZK Blackjack 21",
      wagerMon: activeBet,
      payoutMon: activeBet * mult,
      multiplier: mult,
      usedNonce: roundNonce,
      proofSource: "poker-mental-protocol",
      summaryDetail: `${outcome} · Cards: [${playerCards.join(" ")}] vs [${d.join(" ")}]`,
    });
    setLastReceipt(receipt);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Spade className="w-5 h-5 text-[#8A73FF]" />
        <h1 className="font-display font-extrabold text-xl text-white">
          ZK Blackjack (poker_protocol Encrypted Shoe)
        </h1>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 space-y-4">
          <div>
            <label className="block text-xs text-[#9AA4BF] mb-1.5">
              Wager (MON)
            </label>
            <input
              type="number"
              min="1"
              disabled={phase === "playing"}
              value={wager}
              onChange={(e) => setWager(e.target.value)}
              className="w-full bg-[#0B0D14] border border-white/10 rounded-xl px-3 py-2.5 font-mono-num font-bold text-sm text-white"
            />
          </div>

          {phase === "playing" ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={hitCard}
                className="py-3 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-bold text-sm cursor-pointer"
              >
                Hit
              </button>
              <button
                type="button"
                onClick={standHand}
                className="py-3 rounded-xl bg-[#F5A623] text-[#0B0D14] font-bold text-sm cursor-pointer"
              >
                Stand
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={startDeal}
              className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-display font-extrabold text-base cursor-pointer"
            >
              Deal Encrypted Hand
            </button>
          )}

          {lastReceipt ? (
            <button
              type="button"
              onClick={() => inspectReceipt(lastReceipt)}
              className="w-full p-2.5 rounded-xl bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                ZK Proof {lastReceipt.id}
              </span>
              <span className="font-mono-num">Verify in WASM →</span>
            </button>
          ) : null}
        </div>

        <div className="lg:col-span-8 rounded-2xl bg-[radial-gradient(ellipse_at_center,_#1C3932_0%,_#0F1D1B_100%)] border border-white/10 p-6 flex flex-col items-center justify-between min-h-[360px]">
          <div className="text-center space-y-2">
            <div className="text-xs font-mono-num text-[#9AA4BF]">
              DEALER ({phase === "playing" ? "?" : handTotal(dealerCards)})
            </div>
            <div className="flex items-center gap-2 justify-center">
              {dealerCards.map((c, idx) => (
                <PlayingCard
                  key={idx}
                  card={c}
                  faceDown={phase === "playing" && idx === 1}
                  size="md"
                />
              ))}
            </div>
          </div>

          <div className="px-4 py-1.5 rounded-full bg-[#0B0D14]/85 border border-white/15 text-xs font-bold text-white">
            {statusBanner}
          </div>

          <div className="text-center space-y-2">
            <div className="flex items-center gap-2 justify-center">
              {playerCards.map((c, idx) => (
                <PlayingCard key={idx} card={c} size="md" highlighted />
              ))}
            </div>
            <div className="text-xs font-mono-num text-white font-bold">
              YOU ({handTotal(playerCards)})
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
