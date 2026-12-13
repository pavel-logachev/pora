import fs from 'fs';
import path from 'path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const withNoAndroidBackup = require('../../plugins/withNoAndroidBackup');

describe('Android backup and data extraction configuration', () => {
  const rootDir = path.resolve(__dirname, '../..');

  it('registers withNoAndroidBackup config plugin in app.json', () => {
    const appJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'app.json'), 'utf8'));
    expect(appJson.expo.plugins).toContain('./plugins/withNoAndroidBackup');
  });

  it('plugin sets allowBackup=false and wires explicit backup/extraction rules', () => {
    const mockManifest: { application: Array<{ $: Record<string, string> }> } = {
      application: [{ $: { 'android:allowBackup': 'true' } }],
    };
    withNoAndroidBackup.applyNoBackupToManifest(mockManifest);
    expect(mockManifest.application[0].$['android:allowBackup']).toBe('false');
    expect(mockManifest.application[0].$['android:fullBackupContent']).toBe('@xml/backup_rules');
    expect(mockManifest.application[0].$['android:dataExtractionRules']).toBe('@xml/data_extraction_rules');
  });

  it('plugin XML rules exclude database and local app data from cloud backup and device transfer', () => {
    const { BACKUP_RULES_XML, DATA_EXTRACTION_RULES_XML } = withNoAndroidBackup;
    expect(BACKUP_RULES_XML).toContain('<exclude domain="database" path="." />');
    expect(BACKUP_RULES_XML).toContain('<exclude domain="sharedpref" path="." />');
    expect(DATA_EXTRACTION_RULES_XML).toContain('<cloud-backup>');
    expect(DATA_EXTRACTION_RULES_XML).toContain('<device-transfer>');
    expect((DATA_EXTRACTION_RULES_XML.match(/<exclude domain="database" path="\." \/>/g) || []).length).toBe(2);
  });

  it('matches generated android/ directory when prebuild output is present locally', () => {
    const manifestPath = path.join(rootDir, 'android/app/src/main/AndroidManifest.xml');
    if (!fs.existsSync(manifestPath)) {
      return;
    }
    const manifest = fs.readFileSync(manifestPath, 'utf8');
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).toContain('android:fullBackupContent="@xml/backup_rules"');
    expect(manifest).toContain('android:dataExtractionRules="@xml/data_extraction_rules"');
  });
});
