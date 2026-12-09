import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.ducanh.billbox',
  appName: 'BillBox',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
