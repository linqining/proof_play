//! MagnetarVM RV64IM Challenge Defense Guest (`guest-challenge`)
//!
//! Verifies both Anti-Abort Layer-2 challenge modes in 120-bit Post-Quantum ZK:
//! 1) `ROUND_KIND_SINGLE_SHOT`: Verifies `SHA-256(server_seed) == commit_s`,
//!    `SHA-256(client_seed) == commit_c == evidence_hash`, and derives deterministic VRF.
//! 2) `ROUND_KIND_MENTAL_MINES`: Verifies 2-Party Mental Mines `Gls254Curve` DLEQ reveal tokens
//!    (`reveal_token_proof_v3`) folded into a single deduplicated GLV-`zeta` Pippenger MSM
//!    accelerated natively by MagnetarVM's zero-`s1` **`SYS_GFB254_MUL` (`0x010C`)** precompile,
//!    plus ElGamal decryption point equations `C2 - T_S - T_P == M_idx` and anti-player-abort
//!    (`SignedClick_k` forfeit checks).

#![no_std]
#![no_main]

extern crate alloc;

use alloc::vec;
use alloc::vec::Vec;
use magnetar_guest::ec::{
    add_mod, from_le_bytes, mul_mod, neg_mod, reduce_mod, u256_is_zero, u256_lt, U256, U256_ONE,
};
use magnetar_guest::precompile::{self, Sha256Hasher};
use magnetar_guest::syscall::{sys_gfb254_mul, sys_hint_read};
use magnetar_guest::{entrypoint, io};
use proofplay_core::{
    hmac_sha256, ChallengePublicStatement, ROUND_KIND_MENTAL_MINES, ROUND_KIND_SINGLE_SHOT,
};

entrypoint!(main);

const MASK63: u64 = (1u64 << 63) - 1;
const REVEAL_TOKEN_PROOF_LABEL: &[u8] = b"reveal_token_proof_v3";

const GLS254_R: U256 = [
    0x3CBD_E37C_F43A_8CF5,
    0x3F1A_47DE_DC1A_1DAD,
    0x0000_0000_0000_0000,
    0x2000_0000_0000_0000,
];
const GLS254_MU: U256 = [
    0x1B84_87FC_89A1_F614,
    0x1EEF_ADF1_FAE1_63FC,
    0x9F58_BDDA_363F_E499,
    0x17E6_D0D0_0F54_BC93,
];

#[inline]
fn hint_u256() -> U256 {
    [
        sys_hint_read(),
        sys_hint_read(),
        sys_hint_read(),
        sys_hint_read(),
    ]
}

#[inline]
fn hash_to_scalar_gls254(digest: &[u8; 32]) -> U256 {
    let mut h0 = Sha256Hasher::new();
    h0.update(b"gls254/hts/0:");
    h0.update(digest);
    let lo = reduce_mod(from_le_bytes(&h0.finalize()), GLS254_R);

    let mut h1 = Sha256Hasher::new();
    h1.update(b"gls254/hts/1:");
    h1.update(digest);
    let hi = reduce_mod(from_le_bytes(&h1.finalize()), GLS254_R);

    let r_lo: U256 = [GLS254_R[0], GLS254_R[1], 0, 0];
    let two256_mod_r = neg_mod(mul_mod([8, 0, 0, 0], r_lo, GLS254_R), GLS254_R);
    let s = add_mod(lo, mul_mod(hi, two256_mod_r, GLS254_R), GLS254_R);
    if u256_is_zero(s) { U256_ONE } else { s }
}

#[derive(Clone, Copy)]
struct GuestSha256Transcript {
    state: [u8; 32],
}

impl GuestSha256Transcript {
    #[inline]
    fn new(protocol_name: &[u8]) -> Self {
        let mut h = Sha256Hasher::new();
        h.update(protocol_name);
        Self { state: h.finalize() }
    }

    #[inline]
    fn append_message(&mut self, label: &[u8], msg: &[u8]) {
        let mut h = Sha256Hasher::new();
        h.update(&self.state);
        h.update(&(label.len() as u32).to_le_bytes());
        h.update(label);
        h.update(&(msg.len() as u32).to_le_bytes());
        h.update(msg);
        self.state = h.finalize();
    }

    #[inline]
    fn challenge_gls254(&mut self, label: &[u8]) -> U256 {
        self.append_message(label, b"challenge");
        hash_to_scalar_gls254(&self.state)
    }
}

// ============================================================
// Zero-`s1` `GF(2^254)` Arithmetic via `SYS_GFB254_MUL` (`0x010C`)
// ============================================================

#[repr(C, align(16))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct GFb127([u64; 2]);

impl GFb127 {
    const ZERO: Self = Self([0, 0]);
    const ONE: Self = Self([1, 0]);

    #[inline(always)]
    const fn xor(self, r: Self) -> Self {
        Self([self.0[0] ^ r.0[0], self.0[1] ^ r.0[1]])
    }

    #[inline(always)]
    const fn reduce4(w0: u64, w1: u64, w2: u64, w3: u64) -> Self {
        let h0 = (w2 << 1) | (w1 >> 63);
        let h1 = (w3 << 1) | (w2 >> 63);
        let t0 = w0 ^ h0 ^ (h0 << 63);
        let t1 = (w1 & MASK63) ^ ((h1 ^ (h0 >> 1) ^ (h1 << 63)) & MASK63);
        let r0 = t0 ^ h1 ^ (h1 << 63);
        let r1 = t1 ^ (h1 >> 1);
        Self([r0, r1])
    }

    #[inline(always)]
    const fn mul_sb(self) -> Self {
        let p0 = self.0[0] ^ (self.0[0] << 27);
        let p1 = self.0[1] ^ (self.0[1] << 27) ^ (self.0[0] >> 37);
        let p2 = self.0[1] >> 37;
        let h0 = (p2 << 1) | (p1 >> 63);
        Self([p0 ^ h0 ^ (h0 << 63), (p1 & MASK63) ^ (h0 >> 1)])
    }

    #[inline(always)]
    const fn mul_b(self) -> Self {
        let p0 = self.0[0] ^ (self.0[0] << 54);
        let p1 = self.0[1] ^ (self.0[1] << 54) ^ (self.0[0] >> 10);
        let p2 = self.0[1] >> 10;
        let h0 = (p2 << 1) | (p1 >> 63);
        Self([p0 ^ h0 ^ (h0 << 63), (p1 & MASK63) ^ (h0 >> 1)])
    }
}

#[repr(C, align(16))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct GFb254(GFb127, GFb127);

impl GFb254 {
    const ZERO: Self = Self(GFb127::ZERO, GFb127::ZERO);
    const ONE: Self = Self(GFb127::ONE, GFb127::ZERO);
    const A: Self = Self(GFb127::ZERO, GFb127::ONE);
    const B: Self = Self(GFb127([0x0040_0000_0000_0001, 0]), GFb127::ZERO);
    const SB: Self = Self(GFb127([0x0000_0000_0800_0001, 0]), GFb127::ZERO);

    #[inline(always)]
    const fn is_zero(self) -> bool {
        (self.0 .0[0] | self.0 .0[1] | self.1 .0[0] | self.1 .0[1]) == 0
    }

    #[inline(always)]
    const fn xor(self, r: Self) -> Self {
        Self(self.0.xor(r.0), self.1.xor(r.1))
    }

    #[inline(always)]
    const fn trace(self) -> u64 {
        self.1 .0[0] & 1
    }

    #[inline(always)]
    const fn phi(self) -> Self {
        Self(self.0.xor(self.1), self.1)
    }

    #[inline(always)]
    const fn mul_u(self) -> Self {
        Self(self.1, self.0.xor(self.1))
    }

    #[inline(always)]
    const fn mul_u1(self) -> Self {
        Self(self.0.xor(self.1), self.0)
    }

    #[inline(always)]
    const fn mul_sb(self) -> Self {
        Self(self.0.mul_sb(), self.1.mul_sb())
    }

    #[inline(always)]
    const fn mul_b(self) -> Self {
        Self(self.0.mul_b(), self.1.mul_b())
    }

    #[inline(always)]
    fn mul(self, rhs: Self) -> Self {
        let mut a = [self.0 .0[0], self.0 .0[1], self.1 .0[0], self.1 .0[1]];
        let b = [rhs.0 .0[0], rhs.0 .0[1], rhs.1 .0[0], rhs.1 .0[1]];
        sys_gfb254_mul(&mut a, &b);
        Self(GFb127([a[0], a[1]]), GFb127([a[2], a[3]]))
    }

    #[inline]
    const fn square_inline(self) -> Self {
        #[inline(always)]
        const fn spread32(mut v: u64) -> u64 {
            v &= 0x0000_0000_FFFF_FFFF;
            v = (v | (v << 16)) & 0x0000_FFFF_0000_FFFF;
            v = (v | (v << 8)) & 0x00FF_00FF_00FF_00FF;
            v = (v | (v << 4)) & 0x0F0F_0F0F_0F0F_0F0F;
            v = (v | (v << 2)) & 0x3333_3333_3333_3333;
            (v | (v << 1)) & 0x5555_5555_5555_5555
        }
        #[inline(always)]
        const fn sq127(x: GFb127) -> GFb127 {
            let w0 = spread32(x.0[0]);
            let w1 = spread32(x.0[0] >> 32);
            let w2 = spread32(x.0[1]);
            let w3 = spread32(x.0[1] >> 32);
            GFb127::reduce4(w0, w1, w2, w3)
        }
        let s0 = sq127(self.0);
        let s1 = sq127(self.1);
        Self(s0.xor(s1), s1)
    }
}

#[repr(C, align(16))]
#[derive(Clone, Copy)]
struct GlsNormPt {
    x: GFb254,
    s: GFb254,
}

impl GlsNormPt {
    const NEUTRAL: Self = Self {
        x: GFb254::ZERO,
        s: GFb254::SB,
    };

    #[inline(always)]
    const fn negate(self) -> Self {
        Self {
            x: self.x,
            s: self.s.xor(self.x),
        }
    }

    #[inline(always)]
    const fn zeta(self) -> Self {
        let px = self.x.phi();
        let ps = self.s.phi();
        Self {
            x: px,
            s: ps.xor(px.mul_u1()),
        }
    }
}

#[repr(C, align(16))]
#[derive(Clone, Copy)]
struct GlsProjPt {
    x: GFb254,
    s: GFb254,
    z: GFb254,
    t: GFb254,
}

impl GlsProjPt {
    const NEUTRAL: Self = Self {
        x: GFb254::ZERO,
        s: GFb254::SB,
        z: GFb254::ONE,
        t: GFb254::ZERO,
    };

    #[inline(always)]
    const fn from_norm(p: &GlsNormPt) -> Self {
        Self {
            x: p.x,
            s: p.s,
            z: GFb254::ONE,
            t: p.x,
        }
    }

    #[inline]
    fn add_norm(&self, rhs: &GlsNormPt) -> Self {
        let x1x2 = self.x.mul(rhs.x);
        let s1s2 = self.s.mul(rhs.s);
        let e = self.t.mul(rhs.x).mul_u1();
        let d = self.s.xor(self.t).mul(rhs.s.xor(rhs.x));
        let f = x1x2.square_inline();
        let g = self.z.square_inline();
        let x3 = d.xor(s1s2);
        let z3 = f.xor(g).mul_sb();
        let s3 = g.mul(s1s2.xor(e)).xor(f.mul(d.xor(e))).mul_sb();
        let t3 = x3.mul(z3);
        Self { x: x3, s: s3, z: z3, t: t3 }
    }

    #[inline]
    fn add_proj(&self, rhs: &Self) -> Self {
        let x1x2 = self.x.mul(rhs.x);
        let z1z2 = self.z.mul(rhs.z);
        let s1s2 = self.s.mul(rhs.s);
        let e = self.t.mul(rhs.t).mul_u1();
        let d = self.s.xor(self.t).mul(rhs.s.xor(rhs.t));
        let f = x1x2.square_inline();
        let g = z1z2.square_inline();
        let x3 = d.xor(s1s2);
        let z3 = f.xor(g).mul_sb();
        let s3 = g.mul(s1s2.xor(e)).xor(f.mul(d.xor(e))).mul_sb();
        let t3 = x3.mul(z3);
        Self { x: x3, s: s3, z: z3, t: t3 }
    }

    #[inline]
    fn eq_norm(&self, rhs: &GlsNormPt) -> bool {
        // Complete `(X : S : Z : T)` coset equality matching `PartialEq for Gls254Point`:
        // `self.s * other.t == other.s * self.t` (for normalized `rhs`, `Z' = 1 => other.t = rhs.x`).
        self.s.mul(rhs.x) == rhs.s.mul(self.t)
    }

    #[inline]
    fn xdouble(&self, n: usize) -> Self {
        let mut x = self.x.mul_sb();
        let mut t = self.t.mul_sb();
        let mut z = self.z;
        let mut y = self.s.mul_sb().xor(x.square_inline()).xor(t.mul_u());
        for _ in 0..n {
            let d = x.xor(z.mul_sb()).square_inline();
            let zp = t.square_inline();
            let xp = d.square_inline();
            let e = y.xor(t).xor(d);
            let ye = y.mul(e);
            t = xp.mul(zp);
            x = xp;
            z = zp;
            y = ye.xor(z.mul_u()).xor(z.mul_b()).square_inline().xor(t.mul_u1());
        }
        Self {
            x: z.mul_sb(),
            s: y.xor(x.square_inline()).xor(t.mul_u1()).mul_sb(),
            z: x,
            t: t.mul_sb(),
        }
    }
}

fn decode_gfb254_canonical(comp: &[u8; 32]) -> GFb254 {
    assert!((comp[15] & 0x80) == 0 && (comp[31] & 0x80) == 0, "non-canonical GFb254");
    let u = from_le_bytes(comp);
    GFb254(GFb127([u[0], u[1]]), GFb127([u[2], u[3]]))
}

fn hint_gfb254_canonical() -> GFb254 {
    let u = hint_u256();
    assert!((u[1] >> 63) == 0 && (u[3] >> 63) == 0, "non-canonical GFb254 hint");
    GFb254(GFb127([u[0], u[1]]), GFb127([u[2], u[3]]))
}

#[inline]
fn decode_gls254_norm_verified(comp: &[u8; 32]) -> GlsNormPt {
    let w = decode_gfb254_canonical(comp);
    let f_canon = hint_gfb254_canonical();
    let x_norm = hint_gfb254_canonical();
    if w.is_zero() {
        return GlsNormPt::NEUTRAL;
    }
    let x = x_norm.mul_sb();
    assert_eq!(x.trace(), 0, "GLS-254 canonical Tr(x) != 0");
    let w2 = w.square_inline();
    let f2 = f_canon.square_inline();
    let d = w2.xor(w).xor(GFb254::A);
    let d2 = d.square_inline();
    assert_eq!(d.mul(f_canon), x, "GLS-254 x != d * f_canon");
    assert_eq!(f2.xor(f_canon).mul(d2), GFb254::B, "GLS-254 (f^2+f)*d^2 != B");
    GlsNormPt { x: x_norm, s: x_norm.mul(w2) }
}

fn verify_gls254_single_msm(base_pts: &[GlsNormPt], scalars: &[U256]) {
    let u_len = base_pts.len();
    let mut half_pts = Vec::with_capacity(u_len << 1);
    let mut half_k = Vec::with_capacity(u_len << 1);

    for i in 0..u_len {
        let k1_lo = sys_hint_read();
        let k1_hi_flags = sys_hint_read();
        let k2_lo = sys_hint_read();
        let k2_hi_flags = sys_hint_read();

        let k1_neg = (k1_hi_flags >> 63) != 0;
        let k1_hi = k1_hi_flags & MASK63;
        let k2_neg = (k2_hi_flags >> 63) != 0;
        let k2_hi = k2_hi_flags & MASK63;

        let k1_u256: U256 = [k1_lo, k1_hi, 0, 0];
        let k2_u256: U256 = [k2_lo, k2_hi, 0, 0];
        let k1_s = if k1_neg { neg_mod(k1_u256, GLS254_R) } else { k1_u256 };
        let k2_s = if k2_neg { neg_mod(k2_u256, GLS254_R) } else { k2_u256 };
        let recon = add_mod(k1_s, mul_mod(k2_s, GLS254_MU, GLS254_R), GLS254_R);
        assert_eq!(recon, scalars[i], "GLS-254 GLV split mismatch");

        if (k1_lo | k1_hi) != 0 && !base_pts[i].x.is_zero() {
            half_k.push([k1_lo, k1_hi]);
            half_pts.push(if k1_neg { base_pts[i].negate() } else { base_pts[i] });
        }
        if (k2_lo | k2_hi) != 0 && !base_pts[i].x.is_zero() {
            let zpt = base_pts[i].zeta();
            half_k.push([k2_lo, k2_hi]);
            half_pts.push(if k2_neg { zpt.negate() } else { zpt });
        }
    }

    let m = half_pts.len();
    let (c, num_windows): (usize, usize) = if m <= 160 {
        (5, 26)
    } else if m <= 640 {
        (7, 19)
    } else {
        (8, 17)
    };
    let num_buckets = 1usize << (c - 1);
    let half = num_buckets as i16;
    let full = (1usize << c) as i16;
    let mask_u = full - 1;

    let mut digits = vec![0i16; m << 5];
    for i in 0..m {
        let [lo, hi] = half_k[i];
        let mut le = [0u8; 17];
        le[0..8].copy_from_slice(&lo.to_le_bytes());
        le[8..16].copy_from_slice(&hi.to_le_bytes());
        let mut carry = 0i16;
        let base = i << 5;
        let mut bit_pos = 0usize;
        for w in 0..num_windows {
            let raw = if bit_pos >= 128 {
                0i16
            } else {
                let b_idx = bit_pos >> 3;
                let b_off = bit_pos & 7;
                let word = (le[b_idx] as u32) | ((le[b_idx + 1] as u32) << 8);
                ((word >> b_off) as i16) & mask_u
            };
            let val = raw + carry;
            if val > half {
                digits[base + w] = val - full;
                carry = 1;
            } else {
                digits[base + w] = val;
                carry = 0;
            }
            bit_pos += c;
        }
    }

    let mut buckets = vec![GlsProjPt::NEUTRAL; num_buckets];
    let mut bucket_used = vec![false; num_buckets];
    let mut acc = GlsProjPt::NEUTRAL;
    let mut acc_started = false;

    for w in (0..num_windows).rev() {
        if acc_started {
            acc = acc.xdouble(c);
        }
        bucket_used.fill(false);
        let mut any = false;
        for i in 0..m {
            let d = digits[(i << 5) + w];
            if d > 0 {
                let b = (d - 1) as usize;
                buckets[b] = if bucket_used[b] {
                    buckets[b].add_norm(&half_pts[i])
                } else {
                    bucket_used[b] = true;
                    GlsProjPt::from_norm(&half_pts[i])
                };
                any = true;
            } else if d < 0 {
                let b = (-d - 1) as usize;
                let np = half_pts[i].negate();
                buckets[b] = if bucket_used[b] {
                    buckets[b].add_norm(&np)
                } else {
                    bucket_used[b] = true;
                    GlsProjPt::from_norm(&np)
                };
                any = true;
            }
        }
        if any {
            let mut running = GlsProjPt::NEUTRAL;
            let mut run_init = false;
            let mut win_sum = GlsProjPt::NEUTRAL;
            let mut sum_init = false;
            for b in (0..num_buckets).rev() {
                if bucket_used[b] {
                    running = if run_init {
                        running.add_proj(&buckets[b])
                    } else {
                        run_init = true;
                        buckets[b]
                    };
                }
                if run_init {
                    win_sum = if sum_init {
                        win_sum.add_proj(&running)
                    } else {
                        sum_init = true;
                        running
                    };
                }
            }
            if sum_init {
                acc = if acc_started {
                    acc.add_proj(&win_sum)
                } else {
                    acc_started = true;
                    win_sum
                };
            }
        }
    }

    assert!(acc.x.is_zero(), "GLS-254 folded DLEQ Single-MSM != Neutral");
}

fn read_canonical_scalar() -> (U256, [u8; 32]) {
    let b = io::read_fixed::<32>();
    let s = from_le_bytes(&b);
    assert!(u256_lt(s, GLS254_R), "scalar >= GLS254_R");
    (s, b)
}

fn dleq_challenge(
    pk: &[u8; 32],
    c1: &[u8; 32],
    c2: &[u8; 32],
    token: &[u8; 32],
    t1: &[u8; 32],
    t2: &[u8; 32],
    nonce: &[u8; 32],
) -> U256 {
    let mut tr = GuestSha256Transcript::new(REVEAL_TOKEN_PROOF_LABEL);
    tr.append_message(b"reveal_token_nonce", nonce);
    tr.append_message(b"pk", pk);
    tr.append_message(b"c1", c1);
    tr.append_message(b"c2", c2);
    tr.append_message(b"reveal_token", token);
    tr.append_message(b"t1", t1);
    tr.append_message(b"t2", t2);
    tr.challenge_gls254(b"challenge")
}

fn verify_mental_mines_gfb254(proven_payout_wei_be: &[u8; 32], challenger_fraudulent: u8) {
    let _mine_count = io::read_u64();
    let num_pts = io::read_u64() as usize;
    assert!(num_pts >= 3 && num_pts <= 256, "invalid point arena size");

    let mut arena_comp = Vec::with_capacity(num_pts);
    let mut arena_pts = Vec::with_capacity(num_pts);
    for _ in 0..num_pts {
        let comp = io::read_fixed::<32>();
        let pt = decode_gls254_norm_verified(&comp);
        arena_comp.push(comp);
        arena_pts.push(pt);
    }

    let pid_g = io::read_u64() as usize;
    let pid_pk_s = io::read_u64() as usize;
    let pid_pk_p = io::read_u64() as usize;
    let step_count = io::read_u64() as usize;
    assert!(step_count >= 1 && step_count <= 25, "invalid step count");

    let mut batch_tr = GuestSha256Transcript::new(b"proofplay.mental_mines.dleq.batch.v1");
    let mut acc_scalars = vec![[0u64; 4]; num_pts];
    let mut w_next = batch_tr.challenge_gls254(b"batch_w");

    let add_term = |acc: &mut Vec<U256>, pid: usize, s: U256| {
        acc[pid] = add_mod(acc[pid], s, GLS254_R);
    };

    for _ in 0..step_count {
        let _tile_idx = io::read_u64();
        let pid_c1 = io::read_u64() as usize;
        let pid_c2 = io::read_u64() as usize;
        let pid_card = io::read_u64() as usize;
        let has_player_reveal = io::read_u64() != 0;

        // Server DLEQ reveal proof
        let pid_ts = io::read_u64() as usize;
        let pid_t1_s = io::read_u64() as usize;
        let pid_t2_s = io::read_u64() as usize;
        let (s_s, _) = read_canonical_scalar();
        let (_, nonce_s) = read_canonical_scalar();

        let ch_s = dleq_challenge(
            &arena_comp[pid_pk_s],
            &arena_comp[pid_c1],
            &arena_comp[pid_c2],
            &arena_comp[pid_ts],
            &arena_comp[pid_t1_s],
            &arena_comp[pid_t2_s],
            &nonce_s,
        );
        // Eq S1: s_s*G - T1_s - ch_s*PK_S == 0
        let w1 = w_next;
        w_next = mul_mod(w_next, w1, GLS254_R);
        add_term(&mut acc_scalars, pid_g, mul_mod(w1, s_s, GLS254_R));
        add_term(&mut acc_scalars, pid_t1_s, neg_mod(w1, GLS254_R));
        add_term(&mut acc_scalars, pid_pk_s, neg_mod(mul_mod(w1, ch_s, GLS254_R), GLS254_R));

        // Eq S2: s_s*C1 - T2_s - ch_s*T_S == 0
        let w2 = w_next;
        w_next = add_mod(w_next, [1, 0, 0, 0], GLS254_R);
        add_term(&mut acc_scalars, pid_c1, mul_mod(w2, s_s, GLS254_R));
        add_term(&mut acc_scalars, pid_t2_s, neg_mod(w2, GLS254_R));
        add_term(&mut acc_scalars, pid_ts, neg_mod(mul_mod(w2, ch_s, GLS254_R), GLS254_R));

        if has_player_reveal {
            let pid_tp = io::read_u64() as usize;
            let pid_t1_p = io::read_u64() as usize;
            let pid_t2_p = io::read_u64() as usize;
            let (s_p, _) = read_canonical_scalar();
            let (_, nonce_p) = read_canonical_scalar();

            let ch_p = dleq_challenge(
                &arena_comp[pid_pk_p],
                &arena_comp[pid_c1],
                &arena_comp[pid_c2],
                &arena_comp[pid_tp],
                &arena_comp[pid_t1_p],
                &arena_comp[pid_t2_p],
                &nonce_p,
            );
            // Eq P1: s_p*G - T1_p - ch_p*PK_P == 0
            let w3 = w_next;
            w_next = mul_mod(w_next, w1, GLS254_R);
            add_term(&mut acc_scalars, pid_g, mul_mod(w3, s_p, GLS254_R));
            add_term(&mut acc_scalars, pid_t1_p, neg_mod(w3, GLS254_R));
            add_term(&mut acc_scalars, pid_pk_p, neg_mod(mul_mod(w3, ch_p, GLS254_R), GLS254_R));

            // Eq P2: s_p*C1 - T2_p - ch_p*T_P == 0
            let w4 = w_next;
            w_next = add_mod(w_next, [1, 0, 0, 0], GLS254_R);
            add_term(&mut acc_scalars, pid_c1, mul_mod(w4, s_p, GLS254_R));
            add_term(&mut acc_scalars, pid_t2_p, neg_mod(w4, GLS254_R));
            add_term(&mut acc_scalars, pid_tp, neg_mod(mul_mod(w4, ch_p, GLS254_R), GLS254_R));

            // Verify ElGamal decryption natively with `SYS_GFB254_MUL`: C2 - T_S - T_P == M_idx
            let dec = GlsProjPt::from_norm(&arena_pts[pid_c2])
                .add_norm(&arena_pts[pid_ts].negate())
                .add_norm(&arena_pts[pid_tp].negate());
            assert!(dec.eq_norm(&arena_pts[pid_card]), "ElGamal decryption mismatch");
        } else {
            // Player-forfeit anti-abort step: must be marked fraudulent with zero payout
            assert!(challenger_fraudulent == 1, "missing player reveal requires fraud flag");
            assert_eq!(proven_payout_wei_be, &[0u8; 32], "fraudulent forfeit payout must be 0");
            let _signed_click_digest = io::read_fixed::<32>();
        }
    }

    if challenger_fraudulent == 1 {
        assert_eq!(proven_payout_wei_be, &[0u8; 32], "fraudulent payout must be 0");
    }

    // Verify all folded DLEQ equations in ONE `SYS_GFB254_MUL`-accelerated GLV-`zeta` MSM!
    verify_gls254_single_msm(&arena_pts, &acc_scalars);
}

fn verify_single_shot(evidence_hash: &[u8; 32]) {
    let server_seed = io::read_fixed::<32>();
    let commit_s = io::read_fixed::<32>();
    let commit_c = io::read_fixed::<32>();
    let client_seed_len = io::read_u64() as usize;
    assert!(client_seed_len <= 128, "client_seed too long");
    let mut client_seed = vec![0u8; client_seed_len];
    let words = (client_seed_len + 7) >> 3;
    let mut off = 0usize;
    for _ in 0..words {
        let b = io::read_u64().to_le_bytes();
        let take = (client_seed_len - off).min(8);
        client_seed[off..off + take].copy_from_slice(&b[..take]);
        off += take;
    }

    assert_eq!(precompile::sha256(&server_seed), commit_s, "server_seed commit mismatch");
    let actual_c = precompile::sha256(&client_seed);
    assert_eq!(actual_c, commit_c, "client_seed commit mismatch");
    assert_eq!(&actual_c, evidence_hash, "evidence_hash != commit_c");

    // Derive deterministic VRF output binding both blind commitments
    let _vrf = hmac_sha256(precompile::sha256, &server_seed, &actual_c);
}

fn main() {
    let chain_id = io::read_u64();
    let round_id = io::read_fixed::<32>();
    let ticket_hash = io::read_fixed::<32>();
    let evidence_hash = io::read_fixed::<32>();
    let proven_payout_wei_be = io::read_fixed::<32>();
    let challenger_fraudulent = io::read_u64() as u8;
    let kind = io::read_u64();

    if kind == ROUND_KIND_SINGLE_SHOT {
        verify_single_shot(&evidence_hash);
    } else if kind == ROUND_KIND_MENTAL_MINES {
        verify_mental_mines_gfb254(&proven_payout_wei_be, challenger_fraudulent);
    } else {
        panic!("unsupported challenge round kind");
    }

    let stmt = ChallengePublicStatement {
        chain_id,
        round_id,
        ticket_hash,
        evidence_hash,
        proven_payout_wei_be,
        challenger_fraudulent,
    };
    let digest = stmt.digest(precompile::sha256);
    io::commit_digest(&digest);
}
