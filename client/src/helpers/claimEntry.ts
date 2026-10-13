/**
 * Claim（money-OUT）入口总开关。
 *
 * 关掉的原因不是样式，是这条腿本身还不能对外兑现：出金要靠 treasury/桥的
 * 在库资金与运营私钥（#78），而登录侧目前**不校验 EVM 签名**（#24），
 * `simulated` payout 单又确实会把账本标记成 paid——把按钮放在公开站点上，
 * 等于邀请用户去点一个要么报错、要么"假装付了钱"的操作。
 *
 * 只关入口：`ClaimRewardsModal`、`api/withdrawalClient`、服务端
 * `texas/src/withdrawal.rs` 的提现单与托管账、三语 `navbar-claim_*` /
 * `funds-banner_*` / `claim-*` 文案全部原样保留。链上腿与验签补齐后，把这
 * 一行改成 `true` 即整条回挂，不需要重新实现任何部分。
 */
export const CLAIM_ENTRY_ENABLED: boolean = false;
