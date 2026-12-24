import React, { useState } from 'react';
import { CheckCircle2, Loader2, Server, ShieldCheck, Trash2, X } from 'lucide-react';
import { testUnlimitedOcrServer } from '../engine/unlimitedOcrParser';
import type { TranslationDict } from '../i18n';
import {
  OCR_LANGUAGES,
  type AppSettings,
  type FilterMode,
  type OcrEngineType,
  type UiLanguage,
} from '../types';

interface SettingsModalProps {
  t: TranslationDict;
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onClearAllData: () => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  t,
  settings,
  onSave,
  onClearAllData,
  onClose,
}) => {
  const [draft, setDraft] = useState<AppSettings>({ ...settings });
  const [tab, setTab] = useState<'general' | 'ocr'>('ocr');
  const [testStatus, setTestStatus] = useState<'idle' | 'testing' | 'ok' | 'fail'>('idle');
  const [testDetail, setTestDetail] = useState('');

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleTestUnlimited = async () => {
    setTestStatus('testing');
    setTestDetail('');
    const res = await testUnlimitedOcrServer(draft.unlimitedOcrUrl, draft.unlimitedOcrApiKey);
    if (res.ok) {
      setTestStatus('ok');
      setTestDetail(res.models && res.models.length > 0 ? res.models.join(', ') : t.connectionOk);
    } else {
      setTestStatus('fail');
      setTestDetail(res.error || t.connectionFail);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div className="modal-header">
          <div>
            <h2 id="settings-title">{t.settingsTitle}</h2>
            <p>{t.settingsSubtitle}</p>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label={t.close}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            type="button"
            className={`modal-tab ${tab === 'ocr' ? 'active' : ''}`}
            onClick={() => setTab('ocr')}
          >
            {t.tabOcr}
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'general' ? 'active' : ''}`}
            onClick={() => setTab('general')}
          >
            {t.tabGeneral}
          </button>
        </div>

        <div className="modal-body">
          {tab === 'general' ? (
            <>
              <div className="field-group">
                <label htmlFor="ui-lang-select">{t.uiLanguageLabel}</label>
                <select
                  id="ui-lang-select"
                  value={draft.uiLanguage}
                  onChange={(e) => update('uiLanguage', e.target.value as UiLanguage)}
                >
                  <option value="sq">Shqip</option>
                  <option value="en">English</option>
                </select>
              </div>

              <div className="field-group">
                <label htmlFor="default-filter-select">{t.defaultFilterLabel}</label>
                <select
                  id="default-filter-select"
                  value={draft.defaultFilter}
                  onChange={(e) => update('defaultFilter', e.target.value as FilterMode)}
                >
                  <option value="magic">{t.filterMagic}</option>
                  <option value="bw">{t.filterBw}</option>
                  <option value="sharp">{t.filterSharp}</option>
                  <option value="grayscale">{t.filterGrayscale}</option>
                  <option value="original">{t.filterOriginal}</option>
                </select>
              </div>

              <div className="field-group">
                <label htmlFor="editor-font-select">{t.editorFontLabel}</label>
                <select
                  id="editor-font-select"
                  value={draft.editorFont}
                  onChange={(e) => update('editorFont', e.target.value as 'serif' | 'sans')}
                >
                  <option value="serif">{t.fontSerif}</option>
                  <option value="sans">{t.fontSans}</option>
                </select>
              </div>

              <div className="field-group">
                <label htmlFor="book-order-select">{t.bookOrderLabel}</label>
                <select
                  id="book-order-select"
                  value={draft.bookScanOrder}
                  onChange={(e) => update('bookScanOrder', e.target.value as 'ltr' | 'rtl')}
                >
                  <option value="ltr">{t.bookOrderLtr} (Majtas → Djathtas)</option>
                  <option value="rtl">{t.bookOrderRtl} (Djathtas → Majtas)</option>
                </select>
              </div>

              <label className="toggle-row">
                <div>
                  <strong>{t.cameraFirstLabel}</strong>
                  <span>{t.cameraFirstDesc}</span>
                </div>
                <input
                  type="checkbox"
                  checked={draft.cameraFirstOnLaunch}
                  onChange={(e) => update('cameraFirstOnLaunch', e.target.checked)}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <strong>{t.autoScan}</strong>
                  <span>{t.autoScanOn}</span>
                </div>
                <input
                  type="checkbox"
                  checked={draft.autoScanEnabled}
                  onChange={(e) => update('autoScanEnabled', e.target.checked)}
                />
              </label>

              <div className="info-callout">
                <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{t.storageNote}</span>
              </div>

              <div>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    if (window.confirm(t.confirmClearAll)) {
                      onClearAllData();
                      onClose();
                    }
                  }}
                >
                  <Trash2 size={14} />
                  {t.clearAllData}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="field-group">
                <label htmlFor="default-ocr-lang">{t.defaultOcrLangLabel}</label>
                <select
                  id="default-ocr-lang"
                  value={draft.ocrLanguage}
                  onChange={(e) => update('ocrLanguage', e.target.value)}
                >
                  {OCR_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {draft.uiLanguage === 'sq' ? l.labelSq : l.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field-group">
                <label htmlFor="default-ocr-engine">{t.defaultEngineLabel}</label>
                <select
                  id="default-ocr-engine"
                  value={draft.ocrEngine}
                  onChange={(e) => update('ocrEngine', e.target.value as OcrEngineType)}
                >
                  <option value="tesseract">{t.engineTesseract}</option>
                  <option value="google-vision">{t.engineGoogleVision}</option>
                  <option value="unlimited-ocr">{t.engineUnlimited}</option>
                  <option value="gemini">{t.engineGemini}</option>
                  <option value="openai">{t.engineOpenai}</option>
                </select>
              </div>

              <label className="toggle-row">
                <div>
                  <strong>{t.useBestTessdataLabel}</strong>
                  <span>{t.useBestTessdataDesc}</span>
                </div>
                <input
                  type="checkbox"
                  id="toggle-best-tessdata"
                  checked={draft.useBestTessdata}
                  onChange={(e) => update('useBestTessdata', e.target.checked)}
                />
              </label>

              <div className="field-group">
                <label htmlFor="google-vision-key">{t.googleVisionKeyLabel}</label>
                <input
                  id="google-vision-key"
                  type="password"
                  value={draft.googleVisionApiKey}
                  onChange={(e) => update('googleVisionApiKey', e.target.value)}
                  placeholder="AIza..."
                  autoComplete="off"
                />
                <p className="field-hint">{t.googleVisionHint}</p>
              </div>

              <div
                style={{
                  padding: 13,
                  borderRadius: 'var(--radius-md)',
                  background: '#f8fafc',
                  border: '1px solid var(--border-strong)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 11,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.84rem', fontWeight: 700, color: 'var(--accent)' }}>
                  <Server size={15} />
                  <span>{t.unlimitedSectionTitle}</span>
                </div>
                <p className="field-hint" style={{ margin: 0 }}>
                  {t.unlimitedNote}
                </p>
                <div className="field-group">
                  <label htmlFor="unlimited-url">{t.unlimitedUrlLabel}</label>
                  <input
                    id="unlimited-url"
                    type="url"
                    value={draft.unlimitedOcrUrl}
                    onChange={(e) => {
                      update('unlimitedOcrUrl', e.target.value);
                      setTestStatus('idle');
                    }}
                    placeholder="http://127.0.0.1:10000"
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="field-group">
                    <label htmlFor="unlimited-model">{t.unlimitedModelLabel}</label>
                    <input
                      id="unlimited-model"
                      type="text"
                      value={draft.unlimitedOcrModel}
                      onChange={(e) => update('unlimitedOcrModel', e.target.value)}
                      placeholder="Unlimited-OCR-2"
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="unlimited-key">{t.unlimitedKeyLabel}</label>
                    <input
                      id="unlimited-key"
                      type="password"
                      value={draft.unlimitedOcrApiKey}
                      onChange={(e) => update('unlimitedOcrApiKey', e.target.value)}
                      placeholder="Bearer ..."
                      autoComplete="off"
                    />
                  </div>
                </div>
                <label className="toggle-row" style={{ background: '#fff' }}>
                  <div>
                    <strong>{t.unlimitedCropModeLabel}</strong>
                    <span>{t.unlimitedCropModeDesc}</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.unlimitedOcrCropMode}
                    onChange={(e) => update('unlimitedOcrCropMode', e.target.checked)}
                  />
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleTestUnlimited}
                    disabled={testStatus === 'testing' || !draft.unlimitedOcrUrl.trim()}
                    id="btn-test-unlimited"
                  >
                    {testStatus === 'testing' ? (
                      <Loader2 size={14} className="spin" />
                    ) : testStatus === 'ok' ? (
                      <CheckCircle2 size={14} color="#047857" />
                    ) : (
                      <Server size={14} />
                    )}
                    {testStatus === 'testing' ? t.testingConnection : t.testConnection}
                  </button>
                  {testStatus === 'ok' && (
                    <span className="field-hint" style={{ color: 'var(--success)', fontWeight: 600 }}>
                      {testDetail}
                    </span>
                  )}
                  {testStatus === 'fail' && (
                    <span className="field-hint" style={{ color: 'var(--danger)', fontWeight: 600 }}>
                      {testDetail}
                    </span>
                  )}
                </div>
              </div>

              <label className="toggle-row">
                <div>
                  <strong>{t.autoEnhanceLabel}</strong>
                  <span>{t.autoEnhanceDesc}</span>
                </div>
                <input
                  type="checkbox"
                  checked={draft.autoEnhanceForOcr}
                  onChange={(e) => update('autoEnhanceForOcr', e.target.checked)}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <strong>{t.cleanHyphensLabel}</strong>
                  <span>{t.cleanHyphensDesc}</span>
                </div>
                <input
                  type="checkbox"
                  checked={draft.cleanHyphens}
                  onChange={(e) => update('cleanHyphens', e.target.checked)}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <strong>{t.normalizeSqLabel}</strong>
                  <span>{t.normalizeSqDesc}</span>
                </div>
                <input
                  type="checkbox"
                  checked={draft.normalizeAlbanian}
                  onChange={(e) => update('normalizeAlbanian', e.target.checked)}
                />
              </label>

              <div className="info-callout">
                <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{t.aiPrivacyNote}</span>
              </div>

              <div className="field-group">
                <label htmlFor="gemini-key">{t.geminiKeyLabel}</label>
                <input
                  id="gemini-key"
                  type="password"
                  value={draft.geminiApiKey}
                  onChange={(e) => update('geminiApiKey', e.target.value)}
                  placeholder="AIza..."
                  autoComplete="off"
                />
              </div>

              <div className="field-group">
                <label htmlFor="gemini-model">{t.geminiModelLabel}</label>
                <input
                  id="gemini-model"
                  type="text"
                  value={draft.geminiModel}
                  onChange={(e) => update('geminiModel', e.target.value)}
                  placeholder="gemini-2.5-flash"
                />
              </div>

              <div className="field-group">
                <label htmlFor="openai-key">{t.openaiKeyLabel}</label>
                <input
                  id="openai-key"
                  type="password"
                  value={draft.openaiApiKey}
                  onChange={(e) => update('openaiApiKey', e.target.value)}
                  placeholder="sk-..."
                  autoComplete="off"
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field-group">
                  <label htmlFor="openai-base">{t.openaiBaseLabel}</label>
                  <input
                    id="openai-base"
                    type="url"
                    value={draft.openaiBaseUrl}
                    onChange={(e) => update('openaiBaseUrl', e.target.value)}
                    placeholder="https://api.openai.com/v1"
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="openai-model">{t.openaiModelLabel}</label>
                  <input
                    id="openai-model"
                    type="text"
                    value={draft.openaiModel}
                    onChange={(e) => update('openaiModel', e.target.value)}
                    placeholder="gpt-4o-mini"
                  />
                </div>
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t.cancel}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            id="save-settings-btn"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            {t.save}
          </button>
        </div>
      </div>
    </div>
  );
};
