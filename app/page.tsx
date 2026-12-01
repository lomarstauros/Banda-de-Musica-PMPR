'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useFirebase } from '@/components/providers/firebase-provider';
import { SPLASH_SESSION_KEY } from '@/components/ui/app-splash-screen';

export default function WelcomePage() {
  const { user, loading } = useFirebase();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace('/login');
      return;
    }

    // Se a tela de abertura já foi exibida nesta sessão, vai direto para a tela inicial.
    // Caso contrário, o AppSplashScreen exibe a logo + "Seja bem-vindo" por 2s e redireciona.
    try {
      if (sessionStorage.getItem(SPLASH_SESSION_KEY) === '1') {
        router.replace('/dashboard');
      }
    } catch {
      router.replace('/dashboard');
    }
  }, [user, loading, router]);

  return (
    <div className="min-h-screen bg-[#070b12] flex items-center justify-center p-6">
      <div className="size-44 sm:size-52 rounded-[2.25rem] bg-[#0b101b]/95 border border-white/[0.08] flex items-center justify-center shadow-2xl shadow-black/80 p-6">
        <img
          src="/brasao_banda.png"
          alt="Brasão Banda de Música PMPR"
          className="h-full w-full object-contain drop-shadow-[0_10px_24px_rgba(0,0,0,0.65)]"
        />
      </div>
    </div>
  );
}
