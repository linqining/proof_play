#!/usr/bin/env python3
"""anvil 测试夹具：把开发账户余额设成指定 wei，供 gas 门测试用。"""
import json
import sys
import urllib.request

OP = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
RPC = "http://127.0.0.1:8545"


def rpc(method, params):
    req = urllib.request.Request(
        RPC,
        json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
        headers={"Content-Type": "application/json"},
    )
    return json.loads(urllib.request.urlopen(req, timeout=5).read().decode())


wei = int(sys.argv[1])
print(rpc("anvil_setBalance", [OP, hex(wei)]))
print("now:", rpc("eth_getBalance", [OP, "latest"])["result"], "=", int(rpc("eth_getBalance", [OP, "latest"])["result"], 16), "wei")
