# EqDaily

A daily check-in for Android and the web where **you** decide the questions. Answer them
once a day, then see how your mood, habits and symptoms move over time.

Everything lives on your device, with no account. Your questions and answers never leave it.
Two optional features use the network, both off until you switch them on in Settings: Garmin
sync (Android), which fetches your wellness numbers with your own key, and an anonymous
"which screen was opened" count. Export a backup any time and your data stays yours.

Built with [React Native](https://reactnative.dev) (Expo), targeting Android and the web.

<p>
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/1-today.png" width="200" alt="Today screen with a card per question">
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/2-insights.png" width="200" alt="Insights with a streak summary, patterns, a mood chart and a calendar heatmap">
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/3-insights-more.png" width="200" alt="Insights for checkbox, choice and time questions">
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/6-setup-guide.png" width="200" alt="First-launch setup guide suggesting a starter question">
</p>

## Using it

Three tabs:

- **Today** — one card per question, saved as you answer. Step back a day with `‹` to
  backfill (future days are not reachable). A question you leave alone is *skipped*, not
  "no": skipped answers are never stored and never counted in any statistic.
- **Insights** — per-question graphs and summaries over 7, 30, 90 days or all time, each
  card showing "n of m days answered" so a figure built on three days doesn't look as
  solid as one built on thirty.
- **Settings** — manage questions, export/import, appearance.

### Question types

| Type | You choose | Insights shows |
|---|---|---|
| Slider | lowest and highest value (and optional step) | line chart, average, change vs the previous period |
| Number | optional min/max, unit, 0–4 decimals | line chart, average, change |
| Yes / No | — | % yes and a dot per day |
| Text | multi-line, show most-frequent entries | recent entries, optionally most frequent phrases |
| Checkboxes | options, allow "Other" | each option as a % of answered days |
| Single choice | options, allow "Other" | distribution |
| Time | — | line chart and average time (bedtimes across midnight are handled) |

Things you type into **Other** are remembered and offered next time (most-used first, the
rest behind "More…"). Remove one in the question editor and it stays out of the list but
your old answers keep it.

A question's **type**, and a slider/number's **min/max**, are locked once it has answers —
changing them would silently rewrite your history. Add a new question instead. Labels,
units, options and order stay editable. Archiving a question hides it but keeps its history.

### Your data

On Android the database lives in the app's private storage, so **uninstalling the app
deletes your answers**. On the web it lives in the browser's IndexedDB, so clearing site
data deletes it. Export a backup from Settings before either.

Export produces `eqdaily-YYYY-MM-DD.zip` containing two CSV files, plus a third if you use Garmin sync:

`questions.csv`
```csv
label,type,config_json,sort,archived
Mood,scale,"{""min"":1,""max"":10,""hideFromInsights"":false}",0,
```

`answers.csv`
```csv
date,question,type,value,updated
2026-10-05,Mood,scale,7,2026-10-05T18:42:00Z
```

`garmin.csv` (only when the device holds Garmin readings)
```csv
date,metric,value,complete
2026-10-05,sleep_min,432,1
```

`value` is a number for sliders/numbers, `true`/`false` for yes/no, the text as typed for
text/choice/time (`HH:MM`), and options joined with `|` for checkboxes (empty = "none
today"). Import matches questions by label + type, creates any that are missing, skips
days you already answered unless **Overwrite** is on, and is all-or-nothing: the whole
file is validated first and any problem is reported as `answers.csv row 14: …` with
nothing changed. `garmin.csv` is optional, so backups made before Garmin sync existed still import; when
present it is validated and restored in the same all-or-nothing step, under the same Overwrite switch. A restore
brings your Garmin history back, and the next sync tops up the last 30 days. The web build cannot store Garmin
data, so it skips those rows and says how many. Your Garmin key is never in the backup.

## Privacy

Your questions and answers never leave the device. There are two optional exceptions, both **off by default**:

- **Anonymous usage** (Settings → Privacy → "Share anonymous usage"): EqDaily sends the name of the screen you opened (Today, Insights or Settings) and whether you're on web or Android to a self-hosted [Umami](https://umami.is) counter. No identifiers, no answers, no dates.
- **Garmin sync** (Android only; Settings → Garmin): if you paste your own Garmin Personal API key, EqDaily asks Garmin (`personal.connectapi.garmin.com`) for the wellness numbers you switch on — sleep, resting heart rate, HRV, steps, stress, Body Battery, SpO2, weight and hydration — and shows them on Today and in Insights. It sends only your key and the dates it wants, never your questions or answers. The key is kept in Android's encrypted secure storage; the Garmin numbers stay on the device and are included in the backups you export (so treat a backup as health data), and you can disconnect, or delete the stored Garmin data, at any time.

This is why the Android build declares the `INTERNET` permission, and the only thing it is used for.

## Development

Toolchain is pinned in `mise.toml` (`mise install`). Expo SDK 58.

```bash
make check     # tsc --noEmit && jest — the gate before any commit
make test
make web       # browser build, the no-device iteration story
make android   # Expo dev server, opening on a connected device
```

## Releases

Pushing a tag like `v0.1.0-beta.1` runs `.github/workflows/release.yml`: it runs the tests,
builds a signed APK (arm64 + 32-bit arm) and attaches it to a GitHub Release (a pre-release
when the tag has a `-beta`/`-rc` suffix). Install it directly, or point
[Obtainium](https://github.com/ImranR98/Obtainium) at the repository.

> Every release must be signed with the *same* key or existing users cannot upgrade without
> uninstalling — which deletes their answers. Generate it once, back it up, never commit it.

> Keep to one kind of APK. The per-ABI split APKs and the F-Droid build have higher version codes than
> the universal APK, so Android refuses to replace them with a universal one. The only way across is to
> uninstall, which deletes your answers: export a backup first, then import it afterwards.

Before tagging, write the release notes to a file and run
`make prepare-release TAG=v1.0.1 CHANGELOG=path/to/notes.txt`. It commits
`fdroid-version.txt` and the F-Droid changelogs (`fastlane/metadata/android/en-US/changelogs/<versionCode>.txt`
for both per-ABI splits), which must exist *in the tagged commit* for F-Droid's update checks.
Then `git tag v1.0.1 && git push origin main v1.0.1`. The release also publishes per-ABI split
APKs (`eqdaily-vX-armeabi-v7a.apk`, `-arm64-v8a.apk`): F-Droid's reproducible-build check compares
its own build against those. The recipe lives in [`fdroid/xyz.hub13.eqdaily.yml`](fdroid/xyz.hub13.eqdaily.yml).

Signing setup (once):

```bash
openssl req -x509 -newkey rsa:4096 -nodes -keyout key.pem -out cert.pem -days 10000 -subj "/CN=EqDaily"
openssl pkcs12 -export -inkey key.pem -in cert.pem -name eqdaily -out eqdaily.keystore
base64 -w0 eqdaily.keystore | gh secret set ANDROID_KEYSTORE_BASE64
gh secret set ANDROID_KEYSTORE_PASSWORD   # the export password
gh secret set ANDROID_KEY_PASSWORD        # same value (PKCS12 uses one password)
gh secret set ANDROID_KEY_ALIAS           # eqdaily
```
(`keytool -genkeypair -keystore eqdaily.keystore -storetype PKCS12 -alias eqdaily …` works too.)

## Licence

[GPL-3.0-or-later](LICENSE). If you distribute a modified version, you must publish your
changes under the same licence.
