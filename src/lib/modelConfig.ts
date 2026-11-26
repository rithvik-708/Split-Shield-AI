/**
 * The single place model identifiers and thresholds are defined.
 * These are Remote Config *defaults*; live values come from Remote Config.
 * IDs verified against firebase.google.com/docs/ai-logic/models (Nov 2026):
 * both are listed as Stable for the Gemini Developer API.
 */
export const REMOTE_CONFIG_DEFAULTS = {
  cloud_fallback_model: 'gemini-3.5-flash-lite',
  cloud_reasoning_model: 'gemini-3.8-flash',
  local_char_threshold: 12000,
  feature_search_grounding: true,
  feature_pdf_analysis: true,
  feature_audio_analysis: true,
} as const;

export interface ModelConfig {
  cloudFallbackModel: string;
  cloudReasoningModel: string;
  localCharThreshold: number;
  features: { searchGrounding: boolean; pdfAnalysis: boolean; audioAnalysis: boolean };
  /** Where the values came from — shown in Settings. */
  source: 'remote' | 'defaults';
  fetchedAt: number | null;
}

export const DEFAULT_MODEL_CONFIG: ModelConfig = {
  cloudFallbackModel: REMOTE_CONFIG_DEFAULTS.cloud_fallback_model,
  cloudReasoningModel: REMOTE_CONFIG_DEFAULTS.cloud_reasoning_model,
  localCharThreshold: REMOTE_CONFIG_DEFAULTS.local_char_threshold,
  features: {
    searchGrounding: REMOTE_CONFIG_DEFAULTS.feature_search_grounding,
    pdfAnalysis: REMOTE_CONFIG_DEFAULTS.feature_pdf_analysis,
    audioAnalysis: REMOTE_CONFIG_DEFAULTS.feature_audio_analysis,
  },
  source: 'defaults',
  fetchedAt: null,
};

/** Documented Web on-device ceiling (firebase.google.com/docs/ai-logic/hybrid-on-device-inference). */
export const ON_DEVICE_MAX_TOKENS = 9216;
