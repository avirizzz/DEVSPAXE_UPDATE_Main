// Finds the real compilers/runtimes for /api/execute.
//
// On macOS, /usr/bin/g++, /usr/bin/java and /usr/bin/python3 are stubs: if
// they can't find a real toolchain (or can't spawn it) they pop up the
// "install developer tools / install a JDK" dialog — every single run. A
// Homebrew JDK, for instance, is keg-only and invisible to /usr/bin/java.
// So on macOS we locate the real binaries ourselves, straight from the
// filesystem (no subprocess, so no dialog), and never call a stub unless
// it's the only option. Elsewhere (Linux, the Docker image) PATH is honest
// and we just look the command up on it.

const fs = require('fs');
const path = require('path');
const os = require('os');

const IS_MAC = process.platform === 'darwin';

const isExec = (p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
// "openjdk@17" / "g++-14" → 17 / 14, for picking the newest
const versionOf = (name) => Number((name.match(/(\d+)(?!.*\d)/) || [])[1] || 0);
const newestFirst = (names) => [...names].sort((a, b) => versionOf(b) - versionOf(a));

function onPath(cmd) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, cmd);
    if (isExec(p)) return p;
  }
  return null;
}

const BREW_PREFIXES = ['/opt/homebrew', '/usr/local'];

/** { bin, args, label } for compiling C++, or null. `args` go before the source file. */
function findCpp() {
  if (process.env.CXX && (isExec(process.env.CXX) || onPath(process.env.CXX))) {
    return { bin: process.env.CXX, args: [], label: process.env.CXX };
  }
  if (!IS_MAC) {
    const bin = onPath('g++') || onPath('clang++');
    return bin ? { bin, args: [], label: bin } : null;
  }
  // Homebrew GCC (g++-14 …), newest first
  for (const prefix of BREW_PREFIXES) {
    const gpp = newestFirst(list(path.join(prefix, 'bin')).filter((n) => /^g\+\+-\d+$/.test(n)));
    if (gpp.length) return { bin: path.join(prefix, 'bin', gpp[0]), args: [], label: `Homebrew ${gpp[0]}` };
  }
  // Apple clang from the Command Line Tools or Xcode, pointed at its SDK
  // (called directly, clang doesn't know where the system headers are).
  const appleRoots = [
    { tools: '/Library/Developer/CommandLineTools/usr/bin', sdks: '/Library/Developer/CommandLineTools/SDKs', label: 'Apple clang (Command Line Tools)' },
    { tools: '/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin', sdks: '/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs', label: 'Apple clang (Xcode)' },
  ];
  for (const { tools, sdks, label } of appleRoots) {
    const bin = path.join(tools, 'clang++');
    if (!isExec(bin)) continue;
    const sdk = isDir(path.join(sdks, 'MacOSX.sdk')) ? path.join(sdks, 'MacOSX.sdk') : newestFirst(list(sdks).filter((n) => /^MacOSX[\d.]*\.sdk$/.test(n))).map((n) => path.join(sdks, n))[0];
    if (sdk) return { bin, args: ['-isysroot', sdk], label };
  }
  // Homebrew LLVM
  for (const prefix of BREW_PREFIXES) {
    const bin = path.join(prefix, 'opt', 'llvm', 'bin', 'clang++');
    if (isExec(bin)) return { bin, args: [], label: 'Homebrew LLVM clang++' };
  }
  return null;
}

/** { bin, label } for the `java` launcher, or null. */
function findJava() {
  const home = process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', 'java');
  if (home && isExec(home)) return { bin: home, label: `JAVA_HOME (${process.env.JAVA_HOME})` };
  if (!IS_MAC) {
    const bin = onPath('java');
    return bin ? { bin, label: bin } : null;
  }
  // Homebrew OpenJDK (keg-only, so /usr/bin/java can't see it): openjdk, then openjdk@N newest first
  for (const prefix of BREW_PREFIXES) {
    const kegs = list(path.join(prefix, 'opt')).filter((n) => /^openjdk(@\d+)?$/.test(n));
    const ordered = [...kegs.filter((n) => n === 'openjdk'), ...newestFirst(kegs.filter((n) => n !== 'openjdk'))];
    for (const keg of ordered) {
      const bin = path.join(prefix, 'opt', keg, 'bin', 'java');
      if (isExec(bin)) return { bin, label: `Homebrew ${keg}` };
    }
  }
  // Installed JDKs (Oracle, Temurin, Zulu, IntelliJ downloads, SDKMAN)
  const jvmDirs = ['/Library/Java/JavaVirtualMachines', path.join(os.homedir(), 'Library/Java/JavaVirtualMachines')];
  for (const dir of jvmDirs) {
    for (const jdk of newestFirst(list(dir))) {
      const bin = path.join(dir, jdk, 'Contents', 'Home', 'bin', 'java');
      if (isExec(bin)) return { bin, label: jdk };
    }
  }
  const sdkman = path.join(os.homedir(), '.sdkman/candidates/java/current/bin/java');
  if (isExec(sdkman)) return { bin: sdkman, label: 'SDKMAN java' };
  return null;
}

/** { bin, label } for python3, or null. Whichever python3 is first on PATH, so your installed packages stay where they are. */
function findPython() {
  const bin = onPath('python3');
  return bin ? { bin, label: bin } : null;
}

// Found tools are remembered; missing ones are looked for again next time,
// so installing one doesn't need a server restart.
const cache = {};
const finders = { cpp: findCpp, java: findJava, python: findPython };
function tool(name) {
  if (!cache[name]) cache[name] = finders[name]() || undefined;
  return cache[name] || null;
}

const MISSING = {
  cpp: IS_MAC
    ? 'No C++ compiler found. Install the Command Line Tools with `xcode-select --install` (or `brew install gcc`), then run again.'
    : 'No C++ compiler found on the server. Install g++ (e.g. `apt-get install g++`).',
  java: IS_MAC
    ? 'No Java found. Install a JDK with `brew install openjdk` (or set JAVA_HOME to an installed JDK), then run again.'
    : 'No Java runtime found on the server. Install a JDK (e.g. `apt-get install default-jdk`).',
  python: 'No python3 found on the server.',
};

function describe() {
  return Object.fromEntries(Object.keys(finders).map((n) => [n, tool(n)?.label || null]));
}

module.exports = { tool, MISSING, describe };
