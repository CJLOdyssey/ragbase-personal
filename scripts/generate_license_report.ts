import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { collectLicenseEntries, rejectedEntries, renderLicenseReport } from './license_tools';

const verificationDate = new Date().toISOString().slice(0, 10);
const { root, entries } = collectLicenseEntries();
const rejected = rejectedEntries(entries);

const outputDir = resolve(process.cwd(), 'output/dependency_report');
mkdirSync(outputDir, { recursive: true });
writeFileSync(
  resolve(outputDir, 'licenses.json'),
  `${JSON.stringify(
    {
      project: `${root.name ?? 'unknown'}@${root.version ?? '0.0.0'}`,
      verification_date: verificationDate,
      tool: 'license-checker-rseidelsohn@4.4.2',
      entries,
    },
    null,
    2,
  )}\n`,
);

const report = renderLicenseReport(root, entries, verificationDate);
writeFileSync(resolve(process.cwd(), 'docs/reference/dependency_license_report.md'), report);

const thirdParty = entries.filter((entry) => !entry.isProjectPackage);
process.stdout.write(
  `license report generated: ${thirdParty.length} third-party entries, ${rejected.length} rejected\n`,
);
if (rejected.length > 0) {
  for (const entry of rejected) {
    process.stderr.write(`unapproved license: ${entry.name}@${entry.version} (${entry.license})\n`);
  }
  process.exitCode = 1;
}
