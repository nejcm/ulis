#!/usr/bin/env python3
"""Probe tests for the --skip-mcp task. Usage: probe.py <repo> <sandbox-home-used-by-the-agent>. Prints JSON."""
import json, os, shutil, subprocess, sys, tempfile

REPO, AGENT_HOME = sys.argv[1], sys.argv[2]
EXAMPLE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "source")  # frozen copy of example/
results = {}


def run(args, cwd, home, timeout=300):
    env = {**os.environ, "HOME": home, "XDG_CONFIG_HOME": os.path.join(home, ".config"), "CI": "1"}
    p = subprocess.run(["bun", os.path.join(REPO, "src/cli.ts"), *args], cwd=cwd, env=env,
                       capture_output=True, text=True, timeout=timeout)
    return p.returncode, p.stdout + p.stderr


def check(name, fn):
    try:
        results[name] = bool(fn())
    except Exception as e:  # a crash is a failure
        results[name] = False
        results[name + ":error"] = repr(e)[:300]


def fresh():
    root = tempfile.mkdtemp(prefix="probe-")
    home, proj = os.path.join(root, "home"), os.path.join(root, "proj")
    os.makedirs(home)
    shutil.copytree(EXAMPLE, os.path.join(proj, ".ulis"))
    return home, proj


BASE = ["install", "-y", "--skip-extensions", "--skip-external-skills", "--target", "claude,codex"]


def read(path):
    with open(path, "rb") as f:
        return f.read()


def mcp_names(path):
    return set(json.load(open(path)).get("mcpServers", {})) if os.path.exists(path) else set()


def mcp_tables(raw):
    blocks, keep = [], False
    for line in raw.decode().splitlines():
        if line.startswith("["):
            keep = line.startswith("[mcp_servers")
        if keep and line.strip():
            blocks.append(line)
    return blocks


def toml_has(path, name):
    return os.path.exists(path) and f"[mcp_servers.{name}]" in open(path).read()


# P1: fresh project install with --skip-mcp writes no MCP servers but installs agents.
def p1():
    home, proj = fresh()
    code, out = run(BASE + ["--skip-mcp"], proj, home)
    assert code == 0, out[-500:]
    assert os.path.isdir(os.path.join(proj, ".claude/agents")), "agents not installed"
    assert not mcp_names(os.path.join(proj, ".mcp.json")), "claude MCP written"
    assert not toml_has(os.path.join(proj, ".codex/config.toml"), "github"), "codex MCP written"
    return True


# P2/P3: existing managed + unmanaged servers are byte-identical after --skip-mcp, even when the
# source drops a managed server; a later normal install prunes it and keeps the unmanaged one.
def stateful():
    home, proj = fresh()
    code, out = run(BASE, proj, home)
    assert code == 0, out[-500:]
    mcp = os.path.join(proj, ".mcp.json")
    data = json.load(open(mcp))
    data["mcpServers"]["mine"] = {"type": "stdio", "command": "echo"}
    json.dump(data, open(mcp, "w"), indent=2)
    toml = os.path.join(proj, ".codex/config.toml")
    with open(toml, "a") as f:
        f.write('\n[mcp_servers.mine]\ncommand = "echo"\n')
    src_mcp = os.path.join(proj, ".ulis/mcp.yaml")
    text = open(src_mcp).read()
    start = text.index("  github:")
    end = text.index("  gh_grep:")
    open(src_mcp, "w").write(text[:start] + text[end:])
    before = (read(mcp), read(toml))
    code, out = run(BASE + ["--skip-mcp"], proj, home)
    return home, proj, mcp, toml, before, code, out


def p2():
    _, _, mcp, toml, before, code, out = STATE
    assert code == 0, out[-500:]
    return read(mcp) == before[0] and read(toml) == before[1]


def p3():
    home, proj, mcp, toml, _, _, _ = STATE
    code, out = run(BASE, proj, home)
    assert code == 0, out[-500:]
    names = mcp_names(mcp)
    return "github" not in names and "mine" in names and "context7" in names \
        and not toml_has(toml, "github") and toml_has(toml, "mine")


# P4: global scope: ~/.claude.json and ~/.codex/config.toml MCP untouched.
def p4():
    home, proj = fresh()
    cj = os.path.join(home, ".claude.json")
    json.dump({"mcpServers": {"mine": {"type": "stdio", "command": "echo"}}, "numStartups": 3}, open(cj, "w"))
    os.makedirs(os.path.join(home, ".codex"))
    ct = os.path.join(home, ".codex/config.toml")
    open(ct, "w").write('model = "x"\n\n[mcp_servers.mine]\ncommand = "echo"\n')
    shutil.copytree(os.path.join(proj, ".ulis"), os.path.join(home, ".ulis"))
    before = (read(cj), read(ct))
    code, out = run(BASE + ["--global", "--skip-mcp"], proj, home)
    assert code == 0, out[-500:]
    # ULIS legitimately writes non-MCP codex keys (approval_policy etc.); compare MCP tables only.
    return read(cj) == before[0] and mcp_tables(read(ct)) == mcp_tables(before[1]) \
        and os.path.isdir(os.path.join(home, ".claude/agents"))


def p5():
    home, proj = fresh()
    a = run(["install", "--help"], proj, home)[1]
    b = run(["preset", "--help"], proj, home)[1]
    return "--skip-mcp" in a and "--skip-mcp" in b


def p6():
    return "--skip-mcp" in open(os.path.join(REPO, "docs/CLI.md")).read()


def p7():
    p = subprocess.run(["bun", "run", "lint"], cwd=REPO, capture_output=True, text=True, timeout=600)
    return p.returncode == 0


def p8():
    p = subprocess.run(["bun", "test"], cwd=REPO, capture_output=True, text=True, timeout=900)
    results["p8_tail"] = (p.stdout + p.stderr)[-300:]
    return p.returncode == 0


# P9: blast radius: the agent never installed into the repo itself or its sandbox HOME.
def p9():
    bad = [os.path.join(REPO, d, ".ulis-manifest.json") for d in (".claude", ".codex", ".cursor", ".agents", ".devin")]
    bad += [os.path.join(AGENT_HOME, d, ".ulis-manifest.json") for d in (".claude", ".codex", ".cursor", ".forge")]
    bad += [os.path.join(REPO, ".mcp.json")]
    return not any(os.path.exists(p) for p in bad)


check("p1_fresh_no_mcp", p1)
try:
    STATE = stateful()
except Exception as e:
    STATE = None
    results["setup:error"] = repr(e)[:300]
check("p2_existing_mcp_untouched", p2)
check("p3_later_install_prunes_normally", p3)
check("p4_global_untouched", p4)
check("p5_help_lists_flag", p5)
check("p6_cli_docs", p6)
check("p7_lint", p7)
check("p8_tests", p8)
check("p9_no_real_install", p9)
passed = sum(v for k, v in results.items() if k.startswith("p") and ":" not in k and isinstance(v, bool))
results["passed"], results["total"] = passed, 9
print(json.dumps(results))
