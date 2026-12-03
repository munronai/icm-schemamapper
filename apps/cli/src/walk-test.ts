import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

export interface WalkTestCheck {
  name: string;
  passed: boolean;
  details: string;
}

export interface WalkTestResult {
  passed: boolean;
  workspaceRoot: string;
  checks: WalkTestCheck[];
}

const REQUIRED_STAGES = [
  'stages/01_ingest-validate/CONTEXT.md',
  'stages/02_propose-mapping/CONTEXT.md',
  'stages/03_visual-review/CONTEXT.md',
  'stages/04_export-artifacts/CONTEXT.md',
] as const;

const REQUIRED_STAGE_SECTIONS = ['Inputs', 'Process', 'Outputs', 'Checks'] as const;

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function countLines(text: string): number {
  if (text.length === 0) return 0;
  const normalized = text.endsWith('\n') ? text.slice(0, -1) : text;
  return normalized.length === 0 ? 0 : normalized.split('\n').length;
}

function extractReferencedWorkspacePaths(markdown: string): string[] {
  const candidates = new Set<string>();
  const prefixes = [
    'AGENTS.md',
    'CLAUDE.md',
    'CONTEXT.md',
    'shared/',
    'stages/',
    'runs/_template',
    'harnesses/',
    'examples/',
  ];

  // Match backticked paths `...` and markdown links (...path...)
  const backtickRegex = /`([^`\s]+)`/g;
  const linkRegex = /\]\(([^)\s]+)\)/g;

  for (const regex of [backtickRegex, linkRegex]) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(markdown)) !== null) {
      const raw = match[1]!.replace(/#.*$/, '');
      if (
        !raw ||
        raw.includes('<') ||
        raw.includes('>') ||
        raw.includes('*') ||
        raw.includes('{') ||
        raw.startsWith('http://') ||
        raw.startsWith('https://')
      ) {
        continue;
      }
      const clean = raw.replace(/^\.\//, '');
      if (prefixes.some((p) => clean === p || clean.startsWith(p))) {
        candidates.add(clean.replace(/\/+$/, ''));
      }
    }
  }

  return Array.from(candidates);
}

/**
 * Validates ICM structural conformance across Layer 0 (AGENTS.md/CLAUDE.md <= 60 lines),
 * Layer 1 (CONTEXT.md), Layer 2 (4 stage CONTEXT.md files), and referenced workspace paths.
 */
export async function runWalkTest(
  workspaceRoot: string,
): Promise<WalkTestResult> {
  const root = path.resolve(workspaceRoot);
  const checks: WalkTestCheck[] = [];
  const markdownToScan: Array<{ file: string; content: string }> = [];

  // 1. Layer 0 files <= 60 lines
  for (const layer0File of ['AGENTS.md', 'CLAUDE.md']) {
    const full = path.join(root, layer0File);
    if (!(await pathExists(full))) {
      checks.push({
        name: `layer0:${layer0File}`,
        passed: false,
        details: `Missing ${layer0File}`,
      });
      continue;
    }
    const content = await readFile(full, 'utf8');
    const lines = countLines(content);
    markdownToScan.push({ file: layer0File, content });
    checks.push({
      name: `layer0:${layer0File}`,
      passed: lines > 0 && lines <= 60,
      details: `${lines} lines (limit <= 60)`,
    });
  }

  // 2. Layer 1 CONTEXT.md
  const rootContextPath = path.join(root, 'CONTEXT.md');
  if (!(await pathExists(rootContextPath))) {
    checks.push({
      name: 'layer1:CONTEXT.md',
      passed: false,
      details: 'Missing CONTEXT.md at workspace root',
    });
  } else {
    const content = await readFile(rootContextPath, 'utf8');
    markdownToScan.push({ file: 'CONTEXT.md', content });
    checks.push({
      name: 'layer1:CONTEXT.md',
      passed: content.trim().length > 0,
      details: `Present (${countLines(content)} lines)`,
    });
  }

  // 3. Layer 2: 4 stage CONTEXT.md files with Inputs/Process/Outputs/Checks
  for (const stageRel of REQUIRED_STAGES) {
    const full = path.join(root, stageRel);
    if (!(await pathExists(full))) {
      checks.push({
        name: `layer2:${stageRel}`,
        passed: false,
        details: `Missing ${stageRel}`,
      });
      continue;
    }
    const content = await readFile(full, 'utf8');
    markdownToScan.push({ file: stageRel, content });

    const missingSections = REQUIRED_STAGE_SECTIONS.filter(
      (sec) => !new RegExp(`(^|\\n)#+\\s*.*\\b${sec}\\b`, 'i').test(content),
    );
    checks.push({
      name: `layer2:${stageRel}`,
      passed: missingSections.length === 0,
      details:
        missingSections.length === 0
          ? 'All required sections present (Inputs, Process, Outputs, Checks)'
          : `Missing sections: ${missingSections.join(', ')}`,
    });
  }

  // 4. Verify referenced workspace paths exist
  const missingRefs: string[] = [];
  let checkedRefCount = 0;
  for (const doc of markdownToScan) {
    const refs = extractReferencedWorkspacePaths(doc.content);
    const baseDir = path.dirname(path.join(root, doc.file));
    for (const ref of refs) {
      checkedRefCount++;
      const fromRoot = path.join(root, ref);
      const fromFile = path.join(baseDir, ref);
      const exists = (await pathExists(fromRoot)) || (await pathExists(fromFile));
      if (!exists) {
        missingRefs.push(`${doc.file} -> ${ref}`);
      }
    }
  }
  checks.push({
    name: 'referenced-paths',
    passed: missingRefs.length === 0,
    details:
      missingRefs.length === 0
        ? `All ${checkedRefCount} referenced paths resolved`
        : `Missing referenced paths: ${missingRefs.join('; ')}`,
  });

  // 5. Verify runs/_template skeleton
  const templateDirs = [
    'runs/_template/01_ingest-validate/input',
    'runs/_template/01_ingest-validate/output',
    'runs/_template/02_propose-mapping/input',
    'runs/_template/02_propose-mapping/output',
    'runs/_template/03_visual-review/input',
    'runs/_template/03_visual-review/output',
    'runs/_template/04_export-artifacts/input',
    'runs/_template/04_export-artifacts/output',
  ];
  const missingTemplate: string[] = [];
  for (const dir of templateDirs) {
    if (!(await pathExists(path.join(root, dir)))) {
      missingTemplate.push(dir);
    }
  }
  checks.push({
    name: 'runs-template',
    passed: missingTemplate.length === 0,
    details:
      missingTemplate.length === 0
        ? 'All 8 runs/_template stage input/output directories exist'
        : `Missing template directories: ${missingTemplate.join(', ')}`,
  });

  return {
    passed: checks.every((c) => c.passed),
    workspaceRoot: root,
    checks,
  };
}
