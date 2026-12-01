'use client';

import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { usePathname, useRouter } from 'next/navigation';
import { useFirebase } from '@/components/providers/firebase-provider';

export const SPLASH_SESSION_KEY = 'pmpr_splash_shown';
export const SPLASH_DONE_EVENT = 'pmpr-splash-done';

export function AppSplashScreen() {
  const { user, profile, loading } = useFirebase();
  const pathname = usePathname() || '';
  const router = useRouter();

  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return sessionStorage.getItem(SPLASH_SESSION_KEY) !== '1';
    } catch {
      return false;
    }
  });

  const [timerStarted, setTimerStarted] = useState(false);

  // Não exibe em rotas públicas/login (mas limpa o flag no login para exibir ao entrar)
  const isAuthRoute =
    pathname === '/login' ||
    pathname === '/admin/login' ||
    pathname === '/super-admin/login';

  useEffect(() => {
    if (isAuthRoute) {
      setVisible(false);
      setTimerStarted(false);
      try {
        sessionStorage.removeItem(SPLASH_SESSION_KEY);
      } catch {}
    }
  }, [isAuthRoute]);

  // Se o usuário logou vindo da tela de login e chegou no app sem splash exibido nesta sessão
  useEffect(() => {
    if (isAuthRoute || loading) return;

    if (!user) {
      setVisible(false);
      return;
    }

    let alreadyShown = false;
    try {
      alreadyShown = sessionStorage.getItem(SPLASH_SESSION_KEY) === '1';
    } catch {}

    if (alreadyShown) {
      setVisible(false);
      return;
    }

    setVisible(true);

    if (!timerStarted) {
      setTimerStarted(true);
    }
  }, [user, loading, isAuthRoute, timerStarted]);

  // Aguarda exatamente 2 segundos com a tela de abertura visível e segue para a tela de início
  useEffect(() => {
    if (!visible || !timerStarted || loading || !user) return;

    const timeout = setTimeout(() => {
      try {
        sessionStorage.setItem(SPLASH_SESSION_KEY, '1');
      } catch {}

      setVisible(false);

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event(SPLASH_DONE_EVENT));
      }

      if (pathname === '/') {
        router.replace('/dashboard');
      }
    }, 2000);

    return () => clearTimeout(timeout);
  }, [visible, timerStarted, loading, user, pathname, router]);

  if (isAuthRoute) return null;

  // Nome formatado seguindo o padrão militar já utilizado no app
  const userName = (() => {
    if (profile) {
      const full = `${profile.rank || ''} ${profile.war_name || profile.name || ''}`.trim();
      if (full) return full;
    }
    if (user?.displayName) return user.displayName;
    return '';
  })();

  const userInstrument = profile?.instrument || 'Banda de Música da PMPR';

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="app-splash-screen"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.02 }}
          transition={{ duration: 0.45, ease: 'easeInOut' }}
          className="fixed inset-0 z-[200] bg-[#070b12] flex flex-col items-center justify-center p-6 overflow-hidden select-none"
        >
          {/* Glow radial militar sutil ao fundo (Opção 2 - Military Dark Clean) */}
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 44%, rgba(37, 99, 235, 0.16) 0%, rgba(11, 16, 27, 0.4) 42%, rgba(7, 11, 18, 1) 76%)',
            }}
          />

          <div className="relative z-10 flex flex-col items-center text-center max-w-md w-full gap-6">
            {/* Emblema / Logo Grande da Banda de Música PMPR ao centro */}
            <motion.div
              initial={{ opacity: 0, scale: 0.86, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
              className="relative flex items-center justify-center"
            >
              {/* Aura suave atrás do brasão */}
              <div className="absolute -inset-4 rounded-full bg-blue-600/20 blur-2xl" />

              <div className="relative size-44 sm:size-52 rounded-[2.25rem] bg-[#0b101b]/95 backdrop-blur-2xl border border-white/[0.08] shadow-2xl shadow-black/80 p-6 flex items-center justify-center">
                <img
                  src="/brasao_banda.png"
                  alt="Brasão Banda de Música PMPR"
                  className="w-full h-full object-contain drop-shadow-[0_10px_24px_rgba(0,0,0,0.65)]"
                />
              </div>
            </motion.div>

            {/* Texto Seja bem-vindo + Nome do Usuário */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.15, duration: 0.45, ease: 'easeOut' }}
              className="flex flex-col items-center gap-2"
            >
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/25 text-[11px] font-black uppercase tracking-[0.2em] text-blue-400">
                Banda de Música • PMPR
              </span>

              <p className="text-base sm:text-lg font-medium text-slate-300 mt-2">
                Seja bem-vindo
              </p>

              <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight leading-snug min-h-[2.25rem]">
                {userName || (loading ? '' : 'Militar')}
              </h1>

              {userName && (
                <p className="text-xs font-semibold text-slate-400 tracking-wide">
                  {userInstrument}
                </p>
              )}
            </motion.div>

            {/* Barra de progresso elegante de 2 segundos */}
            <div className="w-44 h-1 rounded-full bg-white/[0.08] overflow-hidden mt-2">
              {timerStarted && (
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 2, ease: 'linear' }}
                  className="h-full w-full origin-left bg-gradient-to-r from-blue-600 via-blue-400 to-indigo-400 rounded-full"
                />
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
