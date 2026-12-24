import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.skanoocr.app',
  appName: 'SkanoOCR',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#f4f5f7',
  },
  plugins: {
    Camera: {
      saveToGallery: false,
    },
  },
};

export default config;
