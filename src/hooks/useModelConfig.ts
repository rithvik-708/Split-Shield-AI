import { useEffect, useState } from 'react';
import { getModelConfig, onModelConfig } from '../lib/firebase';
import type { ModelConfig } from '../lib/modelConfig';

export function useModelConfig(): ModelConfig {
  const [cfg, setCfg] = useState(getModelConfig());
  useEffect(() => {
    const off = onModelConfig(setCfg);
    return () => {
      off();
    };
  }, []);
  return cfg;
}
