import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.ducanh.billbox',
  appName: 'BillBox',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_billbox',
      iconColor: '#C23C26',
    },
  },
};

export default config;
