import { collectLicenseEntries, rejectedEntries } from './license_tools';

const { entries } = collectLicenseEntries();
const rejected = rejectedEntries(entries);
const thirdParty = entries.filter((entry) => !entry.isProjectPackage);

if (rejected.length > 0) {
  for (const entry of rejected) {
    process.stderr.write(`unapproved license: ${entry.name}@${entry.version} (${entry.license})\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write(`license check passed: ${thirdParty.length} third-party dependencies\n`);
}
