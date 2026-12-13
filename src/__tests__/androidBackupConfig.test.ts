import fs from 'fs';
import path from 'path';

describe('Android backup and data extraction configuration', () => {
  const rootDir = path.resolve(__dirname, '../..');

  it('disables allowBackup and wires explicit backup/extraction rules in AndroidManifest.xml', () => {
    const manifest = fs.readFileSync(
      path.join(rootDir, 'android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).toContain('android:fullBackupContent="@xml/backup_rules"');
    expect(manifest).toContain('android:dataExtractionRules="@xml/data_extraction_rules"');
  });

  it('excludes database and local app data from cloud backup and device transfer', () => {
    const backupRules = fs.readFileSync(
      path.join(rootDir, 'android/app/src/main/res/xml/backup_rules.xml'),
      'utf8',
    );
    const extractionRules = fs.readFileSync(
      path.join(rootDir, 'android/app/src/main/res/xml/data_extraction_rules.xml'),
      'utf8',
    );

    expect(backupRules).toContain('<exclude domain="database" path="." />');
    expect(backupRules).toContain('<exclude domain="sharedpref" path="." />');
    expect(extractionRules).toContain('<cloud-backup>');
    expect(extractionRules).toContain('<device-transfer>');
    expect((extractionRules.match(/<exclude domain="database" path="\." \/>/g) || []).length).toBe(2);
  });

  it('registers withNoAndroidBackup config plugin in app.json', () => {
    const appJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'app.json'), 'utf8'));
    expect(appJson.expo.plugins).toContain('./plugins/withNoAndroidBackup');
  });
});
