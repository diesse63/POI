const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function canRunPhp(command) {
  const res = spawnSync(command, ["-v"], { stdio: "ignore" });
  return res.status === 0;
}

function tryWherePhp() {
  const res = spawnSync("where", ["php"], { encoding: "utf8" });
  if (res.status !== 0) return null;
  const first = String(res.stdout || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)[0];
  return first || null;
}

function parseArgs() {
  const args = process.argv.slice(2);
  const portArg = args.find((a) => a.startsWith("--port="));
  const hostArg = args.find((a) => a.startsWith("--host="));
  const rootArg = args.find((a) => a.startsWith("--root="));

  const port = portArg ? Number(portArg.split("=")[1]) : 8000;
  const host = hostArg ? hostArg.split("=")[1] : "127.0.0.1";
  const root = rootArg ? rootArg.split("=")[1] : ".";

  return { port, host, root };
}

function findPhp() {
  if (process.env.PHP_BIN && fs.existsSync(process.env.PHP_BIN)) {
    return process.env.PHP_BIN;
  }

  if (canRunPhp("php")) return "php";

  const wherePhp = tryWherePhp();
  if (wherePhp && fs.existsSync(wherePhp) && canRunPhp(wherePhp)) return wherePhp;

  // Common installs (best-effort)
  const candidates = [
    "C:\\\\xampp\\\\php\\\\php.exe",
    "C:\\\\tools\\\\php\\\\php.exe",
    "C:\\\\Program Files\\\\PHP\\\\php.exe",
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && canRunPhp(candidate)) return candidate;
  }

  return null;
}

function main() {
  const { port, host, root } = parseArgs();
  const phpBin = findPhp();
  if (!phpBin) {
    console.error(
      [
        "PHP non trovato.",
        "",
        "Questo progetto usa `api.php`, quindi serve PHP per `npm run dev`.",
        "",
        "Opzioni:",
        "- Installa PHP (es. XAMPP/Laragon) e aggiungilo al PATH, poi verifica con `php -v`.",
        "- Oppure imposta la variabile d'ambiente `PHP_BIN` con il percorso completo a `php.exe`.",
        "  Esempio (PowerShell):",
        '  $env:PHP_BIN="C:\\\\xampp\\\\php\\\\php.exe"; npm run dev',
      ].join("\n")
    );
    process.exitCode = 1;
    return;
  }

  const resolvedRoot = path.resolve(process.cwd(), root);
  const args = ["-S", `${host}:${port}`, "-t", resolvedRoot];
  const child = spawn(phpBin, args, { stdio: "inherit" });
  child.on("exit", (code) => process.exitCode = code ?? 0);
}

main();

