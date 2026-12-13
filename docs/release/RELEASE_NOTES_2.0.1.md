# Пора 2.0.1 (RuStore Edition)

Дата: 13 декабря 2026  
Пакет: `net.logachev.pora`  
Версия: `2.0.1` (`versionCode 8`)  
Минимальный Android: `7.0` (API 24), целевой SDK: `36`

## Что изменено в 2.0.1

### Приватность на уровне Android
- **Явно запрещен Android Auto Backup и перенос данных между телефонами**: в манифесте выставлены `android:allowBackup="false"`, `android:fullBackupContent="@xml/backup_rules"` и `android:dataExtractionRules="@xml/data_extraction_rules"`.
- Локальная база SQLite (`database`), настройки (`sharedpref`) и файлы приложения явно исключены и из `<cloud-backup>`, и из `<device-transfer>` для Android 6–11 и Android 12+.
- Настройка закреплена Expo-плагином `plugins/withNoAndroidBackup.js` (переживает любые `expo prebuild --clean`) и покрыта автоматическим тестом `src/__tests__/androidBackupConfig.test.ts`.

### Зависимости и безопасность
- Обновлены зависимости приложения и опционального `/backend` (`cross-spawn 7.1.2`, `terser 5.51.4`, `ws 7.5.15 / 8.23.2`, `fastify 5.12.9`, `zod 4.6.7`, `fast-uri 3.1.9 / 4.2.4`, `vitest 5.1.2`).
- Закрыты все critical/high/low алерты Dependabot и все уязвимости `/backend` (`0 vulnerabilities`).

## Контрольные суммы и подпись

- Файл: `Pora-2.0.1-rustore.apk` (`83 292 770` байт)
- SHA-256 APK: `f833834a6b48202ad9018ef6a77801c677facfdb88efa05c45655a67bada7a70`
- SHA-256 сертификата подписи (`CN=Pora Android, O=Pavel Logachev, C=RU`): `b614b5a5af9fde7264c5f42788e51648b6f66ff2473289333d2258d5fb9d510f`

## Проверки

- `aapt2 dump xmltree` на собранном APK: подтверждены `allowBackup=false`, `fullBackupContent` (`xml/backup_rules`) и `dataExtractionRules` (`xml/data_extraction_rules`).
- `apksigner verify` – подпись APK v2 подтверждена.
- `npm run typecheck` (0 ошибок), `npm test -- --runInBand` (23/23 набора, 105 тестов), `npx expo-doctor` (21/21), `backend` (`typecheck`, `vitest` 8/8, `build`).
