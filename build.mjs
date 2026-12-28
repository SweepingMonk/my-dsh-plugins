import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = dirname(fileURLToPath(import.meta.url));
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const plugins = readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

let buildCount = 0;

for (const plugin of plugins) {
  const directory = join(root, plugin);
  const manifestPath = join(directory, "package.json");

  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") continue;
    console.error(`\n[${plugin}] 无法读取 package.json: ${error.message}`);
    process.exit(1);
  }

  if (!manifest.scripts?.build) {
    console.log(`\n[${plugin}] 跳过：没有 build 脚本`);
    continue;
  }

  console.log(`\n[${plugin}] pnpm run build`);
  const result = spawnSync(
    pnpm,
    ["--config.verify-deps-before-run=false", "run", "build"],
    {
      cwd: directory,
      stdio: "inherit",
    },
  );

  if (result.error || result.status !== 0) {
    console.error(
      `\n[${plugin}] 构建失败：${result.error?.message ?? `退出码 ${result.status ?? "未知"}`}`,
    );
    process.exit(result.status ?? 1);
  }

  buildCount += 1;
}

console.log(`\n构建完成：${buildCount} 个插件`);
