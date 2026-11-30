'use client';

import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useFirebase } from '@/components/providers/firebase-provider';

interface AppTutorialModalProps {
  forceOpen?: boolean;
  onClose?: () => void;
}

export function AppTutorialModal({ forceOpen = false, onClose }: AppTutorialModalProps) {
  const { user, profile } = useFirebase();
  const [isOpen, setIsOpen] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [dontShowAgain, setDontShowAgain] = useState(true);

  // Storage key personalizada por usuário
  const storageKey = user ? `pmpr_tutorial_dismissed_${user.uid}` : 'pmpr_tutorial_dismissed_guest';

  useEffect(() => {
    if (forceOpen) {
      setCurrentStep(0);
      setIsOpen(true);
      return;
    }

    if (!user) return;

    // Verifica se já dispensou o tutorial anteriormente
    const dismissed = localStorage.getItem(storageKey);
    if (!dismissed) {
      // Exibe após um pequeno delay para a tela inicial carregar suavemente
      const timer = setTimeout(() => {
        setIsOpen(true);
      }, 700);
      return () => clearTimeout(timer);
    }
  }, [user, forceOpen, storageKey]);

  const handleDismiss = () => {
    if (dontShowAgain) {
      localStorage.setItem(storageKey, 'true');
    }
    setIsOpen(false);
    if (onClose) onClose();
  };

  const handleNext = () => {
    if (currentStep < steps.length - 1) {
      setCurrentStep(prev => prev + 1);
    } else {
      handleDismiss();
    }
  };

  const handlePrev = () => {
    if (currentStep > 0) {
      setCurrentStep(prev => prev - 1);
    }
  };

  const steps = [
    {
      badge: 'Bem-vindo',
      badgeColor: 'bg-blue-500/20 text-blue-400 border-blue-500/30',
      title: 'Aplicativo Oficial Banda PMPR',
      subtitle: `Olá, ${profile?.war_name || profile?.name || 'Militar'}! Conheça as principais funcionalidades para acompanhar suas escalas com rapidez.`,
      icon: 'military_tech',
      iconBg: 'from-blue-600 to-indigo-700',
      highlights: [
        { icon: 'schedule', title: 'Escalas em Tempo Real', desc: 'Acesse instantaneamente escalas de ensaios, concertos, solenidades e serviços operacionais.' },
        { icon: 'notifications_active', title: 'Notificações e Avisos', desc: 'Receba avisos imediatos quando for escalado ou houver comunicados do comando.' },
        { icon: 'description', title: 'PDFs Oficiais Prontos', desc: 'Gere e baixe a escala completa formatada em PDF direto no seu celular.' }
      ]
    },
    {
      badge: 'Tela Inicial',
      badgeColor: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30',
      title: 'Próxima Escala & Aviso Chamativo',
      subtitle: 'O card principal mostra seu próximo compromisso com todos os detalhes essenciais.',
      icon: 'dashboard',
      iconBg: 'from-emerald-600 to-teal-700',
      highlights: [
        { icon: 'person_check', title: 'Banner "Você Está Nessa Escala!"', desc: 'Sempre que você estiver escalado, o card ganha destaque visual imediato com aviso em azul.' },
        { icon: 'swipe', title: 'Deslize com o Dedo (Mobile)', desc: 'No celular, arraste para os lados para alternar entre as próximas escalas com extrema facilidade.' },
        { icon: 'update', title: 'Avanço Automático de Horário', desc: 'Assim que o horário de início de uma escala passa, a próxima escala assume o primeiro lugar.' }
      ]
    },
    {
      badge: 'Detalhes & PDF',
      badgeColor: 'bg-indigo-500/20 text-indigo-400 border-indigo-500/30',
      title: 'Visualizar Escala & Arquivos',
      subtitle: 'Veja quem mais está de serviço com você e acerte os detalhes do evento.',
      icon: 'assignment',
      iconBg: 'from-indigo-600 to-purple-700',
      highlights: [
        { icon: 'groups', title: 'Efetivo e Funções', desc: 'Consulte os músicos escalados, chefe do serviço, fardamento exigido e local de apresentação.' },
        { icon: 'notes', title: 'Observações & Repertório', desc: 'Instruções do chefe do serviço, orientações de palco ou repertório definido.' },
        { icon: 'picture_as_pdf', title: 'Download com 1 Toque', desc: 'Botão vermelho "PDF" para baixar o arquivo com nome simplificado para arquivar ou enviar.' }
      ]
    },
    {
      badge: 'Navegação',
      badgeColor: 'bg-amber-500/20 text-amber-400 border-amber-500/30',
      title: 'Menu de Recursos do App',
      subtitle: 'Acesse os módulos através do menu lateral (computador) ou barra inferior (celular):',
      icon: 'explore',
      iconBg: 'from-amber-600 to-orange-700',
      highlights: [
        { icon: 'calendar_month', title: 'Calendário & Previsões', desc: 'Visão mensal completa de todos os eventos da Banda.' },
        { icon: 'swap_horiz', title: 'Trocas de Serviço', desc: 'Solicite permutas de serviço entre militares de forma rápida e controlada.' },
        { icon: 'event_busy', title: 'Afastamentos & Férias', desc: 'Acompanhamento transparente de licenças e períodos de indisponibilidade.' }
      ]
    },
    {
      badge: 'Pronto para Uso',
      badgeColor: 'bg-blue-500/20 text-blue-300 border-blue-500/30',
      title: 'Tudo Configurado!',
      subtitle: 'Você está pronto para utilizar o app da Banda de Música PMPR. Bom serviço!',
      icon: 'check_circle',
      iconBg: 'from-blue-600 via-indigo-600 to-emerald-600',
      highlights: [
        { icon: 'help_outline', title: 'Precisa rever este tutorial?', desc: 'Você pode reabrir este guia a qualquer momento pelo botão de Ajuda ou em seu Perfil.' },
        { icon: 'security', title: 'Segurança & Privacidade', desc: 'Seus dados e escalas estão protegidos com autenticação e regras militares de segurança.' }
      ]
    }
  ];

  const cur = steps[currentStep];

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          {/* Backdrop escuro com blur com suporte a fechar ao clicar */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={handleDismiss}
            className="fixed inset-0 bg-black/80 backdrop-blur-md"
          />

          {/* Card Principal do Tutorial */}
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 15 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 15 }}
            transition={{ type: 'spring', damping: 25, stiffness: 300 }}
            className="relative w-full max-w-xl rounded-3xl bg-[#0b101b] border border-white/10 shadow-2xl shadow-black/80 flex flex-col overflow-hidden z-10 text-white my-auto"
          >
            {/* Faixa Superior com Gradiente Militar */}
            <div className="relative p-5 sm:p-6 pb-4 bg-gradient-to-br from-[#121826] via-[#0e1422] to-[#0b101b] border-b border-white/[0.08]">
              {/* Botão de Fechar / Pular no topo direito com 1 clique */}
              <div className="flex items-center justify-between gap-3">
                <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider border ${cur.badgeColor}`}>
                  <span>{cur.badge}</span>
                  <span className="opacity-60">•</span>
                  <span>Passo {currentStep + 1} de {steps.length}</span>
                </span>

                <button
                  onClick={handleDismiss}
                  title="Pular Tutorial e ir para o App"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white text-xs font-bold transition-all border border-white/[0.08] cursor-pointer"
                >
                  <span>Pular</span>
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              </div>

              {/* Título e Ícone do Passo Atual */}
              <div className="flex items-start gap-4 mt-4">
                <div className={`size-12 sm:size-14 rounded-2xl bg-gradient-to-br ${cur.iconBg} flex items-center justify-center shrink-0 shadow-lg border border-white/20`}>
                  <span className="material-symbols-outlined text-[28px] sm:text-[32px] text-white">
                    {cur.icon}
                  </span>
                </div>
                <div className="flex flex-col min-w-0">
                  <h3 className="text-lg sm:text-xl font-black text-white tracking-tight leading-snug">
                    {cur.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-400 mt-1 leading-relaxed">
                    {cur.subtitle}
                  </p>
                </div>
              </div>
            </div>

            {/* Conteúdo / Destaques do Passo */}
            <div className="p-5 sm:p-6 flex flex-col gap-3 max-h-[50vh] overflow-y-auto">
              {cur.highlights.map((h, i) => (
                <div
                  key={i}
                  className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.05] border border-white/[0.06] transition-colors"
                >
                  <div className="size-9 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-400 flex items-center justify-center shrink-0 mt-0.5">
                    <span className="material-symbols-outlined text-[20px]">{h.icon}</span>
                  </div>
                  <div className="flex flex-col min-w-0">
                    <h4 className="text-xs sm:text-sm font-bold text-white tracking-tight">
                      {h.title}
                    </h4>
                    <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5 leading-relaxed">
                      {h.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Rodapé com Checkbox "Não mostrar mais" e Navegação */}
            <div className="p-5 sm:p-6 pt-4 bg-[#080d16] border-t border-white/[0.08] flex flex-col gap-4">
              {/* Checkbox de preferência do usuário */}
              <label className="flex items-center gap-2.5 cursor-pointer select-none group">
                <input
                  type="checkbox"
                  checked={dontShowAgain}
                  onChange={(e) => setDontShowAgain(e.target.checked)}
                  className="size-4 rounded border-gray-600 text-blue-600 focus:ring-blue-500 bg-white/10 cursor-pointer"
                />
                <span className="text-xs text-slate-300 group-hover:text-white transition-colors font-medium">
                  Não mostrar este tutorial novamente ao iniciar o app
                </span>
              </label>

              {/* Botões de Ação */}
              <div className="flex items-center justify-between gap-3">
                {/* Dots indicadores de passo */}
                <div className="flex items-center gap-1.5">
                  {steps.map((_, idx) => (
                    <button
                      key={idx}
                      onClick={() => setCurrentStep(idx)}
                      className={`size-2 rounded-full transition-all cursor-pointer ${
                        idx === currentStep ? 'w-5 bg-blue-500' : 'bg-white/20 hover:bg-white/40'
                      }`}
                      title={`Ir para passo ${idx + 1}`}
                    />
                  ))}
                </div>

                {/* Botões Voltar / Próximo / Concluir */}
                <div className="flex items-center gap-2">
                  {currentStep > 0 && (
                    <button
                      onClick={handlePrev}
                      className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white text-xs font-bold transition-all border border-white/[0.08] cursor-pointer"
                    >
                      Voltar
                    </button>
                  )}

                  <button
                    onClick={handleNext}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black shadow-lg shadow-blue-900/50 border border-blue-400/30 transition-all active:scale-95 cursor-pointer"
                  >
                    <span>{currentStep === steps.length - 1 ? 'Entrar no App' : 'Próximo'}</span>
                    <span className="material-symbols-outlined text-[16px]">
                      {currentStep === steps.length - 1 ? 'login' : 'arrow_forward'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
