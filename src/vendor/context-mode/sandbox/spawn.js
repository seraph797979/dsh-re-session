// impl/03 §5, AS2, AS3: the one process-spawn path for sandboxed code. argv only, shell:false,
// env supplied by the caller (buildChildEnv), raw Buffers up to maxBytes (D-1611-COLLECT-BOUND-1), never rejects.
import { spawn,                          } from "node:child_process";
import path from "node:path";
                                                      
import { COLLECT_MAX_BYTES, KILL_GRACE_MS, PIPE_DRAIN_MAX_MS, PIPE_EOF_GRACE_MS } from "../contracts/constants.js";
import { killTree } from "./kill.js";
import { findRuntime } from "./runtimes.js";

                             
              
                              
                      
                    
                 
                                                                                                                  
                                                                                 
                    
 

                            
                 
                 
                          
                                                 
                                                                                                                                  
                 
                                                                                                                   
                              
 

const NOT_STARTED            = Object.freeze({ stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: null, killed: null });

/**
 * DEVIATIONS D-M2-R3-3: Windows cannot start an extensionless `#!/bin/sh` shim (pyenv-win, #1208/#1209)
 * directly, so it runs as `[sh.exe, shim, ...args]` with the sh that `findRuntime("shell")` finds on
 * PATH. No sh on PATH: null, and the caller's SPAWN_FAILED line names the shim (argv[0]).
 */
function startArgv(argv          )                  {
  if (process.platform !== "win32" || path.extname(argv[0]) !== "") return argv;
  const sh = findRuntime("shell");
  return sh === null ? null : [sh, ...argv];
}

export function runProcess(argv          , o            )                     {
  return new Promise           ((resolve) => {
    const isWin = process.platform === "win32";
    const start = startArgv(argv);
    if (start === null) return resolve(NOT_STARTED);
    let child                                                          ;
    try {
      // stdout and stderr are always pipes; stdin is a pipe only when there is input to write.
      child = spawn(start[0], start.slice(1), {
        cwd: o.cwd,
        env: o.env,
        // D-1577-STDIN-NULL-1 (#1577): with no input the child's stdin is the null device, as in a terminal with
        // `< /dev/null`. An ended pipe is a socket on Unix (libuv socketpair), and a tool that reads a readable stdin
        // when given no path (rg searches stdin, not ./, when stdin is a file, FIFO or socket) found nothing.
        stdio: [o.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
        shell: false,
        // Step 1: POSIX group leader so killTree's -pid reaches grandchildren.
        detached: !isWin,
        // DEVIATIONS D-M2-T4-2: #384/#1154 (GP4/windows-hide-console-on-spawn); no-op on POSIX.
        windowsHide: true,
      })                                                            ;
    } catch {
      // Step 7 / D-M2-R3-3: spawn throws (not emits) on bad argv or Windows EINVAL; still never reject.
      return resolve(NOT_STARTED);
    }
    const stdoutChunks           = [];
    const stderrChunks           = [];
    let killedBy                                         = null;
    const maxBytes = o.maxBytes ?? COLLECT_MAX_BYTES;
    let collected = 0;
    let settled = false;

    let held = false;
    let exited = false;
    let graceTimer                                           ;
    let drainTimer                                           ;
    let stopTimer                                           ;

    const kill = ()       => {
      if (child.pid !== undefined) killTree(child.pid);
      // The direct child may already be gone while a survivor holds the pipes: bound the wait.
      if (stopTimer === undefined) stopTimer = setTimeout(() => finishHeld(true), KILL_GRACE_MS);
    };
    const onAbort = ()       => {
      if (killedBy !== null || settled) return;
      killedBy = "cancel";
      clearTimeout(timer);
      kill();
    };
    const timer = setTimeout(() => {
      if (killedBy !== null || settled) return;
      killedBy = "timeout";
      kill();
    }, o.timeoutMs);

    const settle = (exitCode               , exitSignal                        = null)       => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      clearTimeout(drainTimer);
      clearTimeout(stopTimer);
      o.signal.removeEventListener("abort", onAbort);
      const over = killedBy === "output"; // D-1611-COLLECT-BOUND-1: what came before the bound is not kept either
      resolve({
        stdout: over ? Buffer.alloc(0) : Buffer.concat(stdoutChunks),
        stderr: over ? Buffer.alloc(0) : Buffer.concat(stderrChunks),
        exitCode,
        killed: killedBy,
        ...(held ? { held: true } : {}),
        ...(exitCode === null && exitSignal !== null && killedBy === null ? { exitSignal } : {}),
      });
    };
    // D-1337-EXIT-SETTLE-1 (#1337): the pipes did not end in time. What arrived is kept whole, the pipes are
    // destroyed, and the process group is killed so a survivor cannot hold them (POSIX: the group outlives its leader).
    // D-R59-D5-DRAIN-1: a timer that fires after a loop stall has not seen the pipes yet (timers run before poll), so the
    // cut waits one poll phase (setImmediate): the bytes the pipes already hold are read first. A chunk read in that poll
    // restarted the grace (bump), so the idle cut stands down; the drain cap and the kill cut (force) still go on.
    const finishHeld = (force = false)       => {
      if (settled) return;
      const seen = chunkCount;
      setImmediate(() => {
        if (settled || (!force && chunkCount !== seen)) return;
        held = exited && killedBy === null && !(child.stdout.readableEnded && child.stderr.readableEnded);
        child.stdout.destroy();
        child.stderr.destroy();
        if (child.pid !== undefined) killTree(child.pid);
        settle(child.exitCode, child.signalCode);
      });
    };
    // A data chunk restarts the idle grace, so a large output that is still flowing is not cut.
    let chunkCount = 0;
    const bump = ()       => {
      chunkCount++;
      if (!exited || settled) return;
      clearTimeout(graceTimer);
      graceTimer = setTimeout(finishHeld, PIPE_EOF_GRACE_MS);
    };

    // D-1611-COLLECT-BOUND-1: the chunk that passes maxBytes stops the run; the arrays are dropped at once.
    const keep = (into          , chunk        )       => {
      if (killedBy === "output") return;
      collected += chunk.length;
      if (collected > maxBytes) {
        stdoutChunks.length = 0;
        stderrChunks.length = 0;
        if (killedBy === null && !settled) { killedBy = "output"; clearTimeout(timer); kill(); }
        return;
      }
      into.push(chunk);
      bump();
    };
    child.stdout.on("data", (chunk        ) => keep(stdoutChunks, chunk));
    child.stderr.on("data", (chunk        ) => keep(stderrChunks, chunk));
    // DEVIATIONS D-M2-T4-3: "close" (exit + stdio drained), so no tail bytes are lost.
    child.on("close", (code               , sig                       ) => settle(code, sig));
    // D-1337-EXIT-SETTLE-1: "exit" starts a short bounded drain; "close" inside it settles at once.
    child.on("exit", () => {
      if (settled) return;
      exited = true;
      graceTimer = setTimeout(finishHeld, PIPE_EOF_GRACE_MS);
      drainTimer = setTimeout(() => finishHeld(true), PIPE_DRAIN_MAX_MS);
    });
    // Step 7: spawn-level failure (ENOENT argv[0], missing cwd) resolves, never rejects.
    child.on("error", () => settle(null));

    // A child that exits before reading stdin makes the write fail with EPIPE; the exit result
    // already carries the outcome, so the stdin stream error is not a second result.
    if (child.stdin !== null) {
      child.stdin.on("error", () => {});
      if (o.stdin !== undefined) child.stdin.write(o.stdin);
      child.stdin.end();
    }

    if (o.signal.aborted) onAbort();
    else o.signal.addEventListener("abort", onAbort, { once: true });
  });
}
