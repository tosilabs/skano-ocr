# SkanoOCR

Aplikacion Android dhe Web për skanimin e librave dhe dokumenteve (i frymëzuar nga **vFlat Scan**), me **Auto-Crop**, menaxhim me **folder-a**, heqje gishtash/shënimesh, lexim zanor (**TTS**), eksportim në **PDF / DOCX / TXT / MD / JPG (ZIP)** dhe **5 motorë OCR** të optimizuar për **Maqedonisht cirilik (`mkd`)** dhe **Shqip (`sqi`)**.

## Veçoritë kryesore
- **Kamera si vFlat:** Auto-Crop në kohë reale, Auto-Scan me unazë stabiliteti, shkrepje me prekje, tajmer (`3s` / `5s`), modalitet **libër (2 faqe)** me `M → D` / `D → M`.
- **Përpunim imazhi lokal:** Korrigjim perspektive me 4 pika, drejtim i lakimit të librit, 5 filtra (`Magjik`, `Bardh e Zi`, `I mprehtë`, `Gri`, `Origjinal`), furçë **Gishti** për fshirjen e gishtave/shënimeve.
- **Folder-a & Rrjetë e vogël faqesh:** Organizim në folder-a, kërkim i tekstit OCR në të gjitha dokumentet, zgjedhje e shumëfishtë (`Zgjidh`) me bar veprimesh (`OCR`, `Eksporto`, `Fshij`).
- **5 Motorë OCR:**
  1. **Lokal Offline (Tesseract LSTM `tessdata_best`)** — punon edhe pa internet pas shkarkimit të modelit; **`mkd` (Maqedonisht cirilik)** është parazgjedhur, plus `mkd+sqi`, `sqi`, `eng`, `srp`, `bul`, etj.
  2. **Google Cloud Vision (`DOCUMENT_TEXT_DETECTION`)** — i njëjti motor që përdor vFlat (1,000 faqe/muaj falas me API key të Google Cloud).
  3. **Baidu Unlimited-OCR 2** — lidhet me serverin tuaj SGLang / vLLM (`https://github.com/baidu/Unlimited-OCR`) për skanim me shumë faqe.
  4. **Gemini AI Vision** — opsionale me API key lokal.
  5. **OpenAI Vision** (ose endpoint kompatibil) — opsionale me API key lokal.
- **Eksportim & Ndarje:** `PDF` (Vetëm Foto / PDF+OCR / Tekst), `JPG` / `ZIP (JPG)`, `Word (.DOCX)`, `.TXT` (UTF-8 BOM për cirilik), `.MD` dhe **Share Sheet** në Android.
- **TTS & Tema leximi:** Lexim zanor (`Dëgjo`) dhe 4 tema (`E bardhë`, `Sepia`, `E gjelbër`, `E errët`).

> **Shënim privatësie:** Të gjitha skanimet ruhen lokalisht në pajisje (`IndexedDB`). Çelësat API ruhen vetëm lokalisht në pajisjen tuaj (`localStorage`).

## Instalimi në Android
Shkarkoni **`SkanoOCR.apk`** nga seksioni [Releases](https://github.com/tosilabs/skano-ocr/releases) dhe lejoni *Install unknown apps* në telefonin Android.

## Zhvillimi lokal
```bash
npm install
npm run dev
```

Ndërtimi i APK-së (kërkon Android SDK & Java 21):
```bash
npm run build
npx cap sync android
./android/gradlew -p android assembleRelease
```
