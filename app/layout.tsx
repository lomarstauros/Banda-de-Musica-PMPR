import type {Metadata} from 'next';
import './globals.css'; // Global styles
import FirebaseProvider from '@/components/providers/firebase-provider';
import NotificationInitializer from '@/components/notifications/notification-initializer';
import { AppShell } from '@/components/ui/app-shell';

export const metadata: Metadata = {
  title: 'Banda de Música PMPR',
  description: 'Gerenciamento de escalas de serviço',
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/icon-192x192.png?v=2', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512x512.png?v=2', sizes: '512x512', type: 'image/png' },
    ],
    apple: [
      { url: '/apple-touch-icon.png?v=2', sizes: '180x180', type: 'image/png' },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Banda PMPR',
  },
};

export const viewport = {
  themeColor: '#070b12',
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="pt-BR" className="dark">
      <head>
        <link rel="icon" href="/icon-192x192.png?v=2" sizes="192x192" type="image/png" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=2" sizes="180x180" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@300;400;500;600;700;800&family=Spline+Sans:wght@300;400;500;600;700&family=Noto+Sans:wght@400;500;700&display=swap" rel="stylesheet" />
        <link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=swap" rel="stylesheet" />
      </head>
      <body suppressHydrationWarning className="bg-background-light dark:bg-background-dark font-sans antialiased text-slate-900 dark:text-white flex flex-col min-h-screen">
        <FirebaseProvider>
          <NotificationInitializer />
          <AppShell>
            {children}
          </AppShell>
          <footer className="w-full py-4 mt-auto text-center text-[11px] sm:text-xs text-slate-500/80 dark:text-slate-400/80 bg-background-light/50 dark:bg-background-dark/50 backdrop-blur-sm relative z-10 border-t border-slate-200/50 dark:border-slate-800/50">
            <p className="font-medium tracking-wide">&copy; {new Date().getFullYear()} Stauros Studios&reg;. Todos os direitos reservados.</p>
          </footer>
        </FirebaseProvider>
      </body>
    </html>
  );
}
