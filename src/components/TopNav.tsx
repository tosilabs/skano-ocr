import React from 'react';
import { ScanLine, Settings, ShieldCheck, Sparkles } from 'lucide-react';
import type { TranslationDict } from '../i18n';
import type { AppSettings, UiLanguage } from '../types';

interface TopNavProps {
  t: TranslationDict;
  settings: AppSettings;
  onGoHome: () => void;
  onOpenSettings: () => void;
  onChangeUiLang: (lang: UiLanguage) => void;
}

export const TopNav: React.FC<TopNavProps> = ({
  t,
  settings,
  onGoHome,
  onOpenSettings,
  onChangeUiLang,
}) => {
  const isGoogleVision =
    settings.ocrEngine === 'google-vision' && Boolean(settings.googleVisionApiKey.trim());
  const isUnlimited =
    settings.ocrEngine === 'unlimited-ocr' && Boolean(settings.unlimitedOcrUrl.trim());
  const aiReady =
    isGoogleVision ||
    isUnlimited ||
    (settings.ocrEngine === 'gemini' && Boolean(settings.geminiApiKey.trim())) ||
    (settings.ocrEngine === 'openai' && Boolean(settings.openaiApiKey.trim()));
  const statusLabel = isGoogleVision
    ? t.googleVisionConnected
    : isUnlimited
    ? t.unlimitedConnected
    : aiReady
    ? t.aiConnected
    : t.offlineReady;

  return (
    <header className="top-nav">
      <button type="button" className="brand" onClick={onGoHome} id="nav-brand-btn">
        <span className="brand-mark" aria-hidden="true">
          <ScanLine size={19} strokeWidth={2.4} />
        </span>
        <span className="brand-title">{t.appName}</span>
      </button>

      <div className="nav-right">
        <span className={`nav-status-pill ${aiReady ? 'ai' : ''}`}>
          {aiReady ? <Sparkles size={13} /> : <ShieldCheck size={13} />}
          {statusLabel}
        </span>

        <div className="lang-toggle" role="group" aria-label="Interface language">
          <button
            type="button"
            className={settings.uiLanguage === 'sq' ? 'active' : ''}
            onClick={() => onChangeUiLang('sq')}
            id="lang-btn-sq"
          >
            SQ
          </button>
          <button
            type="button"
            className={settings.uiLanguage === 'en' ? 'active' : ''}
            onClick={() => onChangeUiLang('en')}
            id="lang-btn-en"
          >
            EN
          </button>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onOpenSettings}
          id="nav-settings-btn"
          aria-label={t.settings}
        >
          <Settings size={15} />
          <span>{t.settings}</span>
        </button>
      </div>
    </header>
  );
};
