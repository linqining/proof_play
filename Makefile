# ProofPlay v2 — Top-Level Workspace Tasks
# Full-stack provable gaming & high-frequency arena on Monad (MagnetarVM x poker_protocol)

.PHONY: up dev daemon status stop logs build test test-contracts test-platform test-web clean help

up: ## 一键启动全栈（Anvil 10143 + Monad 合约部署 + MagnetarVM 网关 :9090 + Next.js 生产站 :3000）
	./scripts/run-proofplay.sh up

dev: ## 一键启动全栈开发模式（Next.js 前端热更新 :3000）
	./scripts/run-proofplay.sh dev

daemon: ## 后台常驻启动全栈并等待健康检查通过
	./scripts/run-proofplay.sh daemon

status: ## 查看 Anvil / MagnetarVM 网关 / Web 状态与已部署合约清单
	./scripts/run-proofplay.sh status

stop: ## 停止后台运行的 ProofPlay 服务
	./scripts/run-proofplay.sh stop --all

logs: ## 实时查看 .proofplay/logs 下的三端日志
	./scripts/run-proofplay.sh logs

build: ## 全量编译 RV64IM Guest 电路、网关、Monad 合约与 Next.js 生产包
	./scripts/run-proofplay.sh build

test: test-contracts test-platform test-web ## 运行合约、平台内核与前端全量校验

test-contracts: ## 运行 Monad 结算与抗审查罚没合约测试（Foundry）
	cd contracts/monad && PATH="$(HOME)/.foundry/bin:$$PATH" forge test

test-platform: ## 运行 ProofPlay 平台 Rust 工作区测试（release 模式）
	cd platform && cargo test --release --workspace

test-web: ## 运行 Next.js 前端 TypeScript 类型检查
	cd web && pnpm typecheck

clean: ## 清理构建缓存与 .proofplay 本地运行态目录
	rm -rf .proofplay web/.next web/tsconfig.tsbuildinfo contracts/monad/out contracts/monad/cache

help: ## 列出所有可用命令
	@grep -E '^[a-zA-Z0-9_-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ?' '{printf "  make %-15s %s\n", $$1, $$2}'
