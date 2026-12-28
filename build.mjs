import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = dirname(fileURLToPath(import.meta.url));
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const plugins = readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const targets = [];
const missingDependencies = [];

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

  targets.push({ plugin, directory });
  const needsDependencies = [manifest.dependencies, manifest.devDependencies]
    .some((dependencies) => Object.keys(dependencies ?? {}).length > 0);
  if (needsDependencies && !statSync(join(directory, "node_modules"), { throwIfNoEntry: false })?.isDirectory()) {
    missingDependencies.push(plugin);
  }
}

if (missingDependencies.length > 0) {
  console.error("\n构建预检失败：以下插件缺少本地依赖，未启动构建。");
  for (const plugin of missingDependencies) {
    console.error(`  [${plugin}] 缺少 node_modules；请在该目录运行 pnpm install --frozen-lockfile --ignore-scripts`);
  }
  process.exit(1);
}

for (const { plugin, directory } of targets) {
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
}

console.log(`\n构建完成：${targets.length} 个插件`);
