import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useFinancial } from '../../context/FinancialContext';
import { aiService, AIChatMessage, ParsedTransactionAI } from '../../services/aiService';
import { useModalEscape } from '../../hooks/useModalEscape';
import { formatVND, getLocalDateString } from '../../utils/formatters';
import {
  Sparkles,
  Send,
  Bot,
  User,
  X,
  Key,
  Check,
  RotateCcw,
  Zap,
  ExternalLink,
  MessageSquare,
  CheckCircle2,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Camera,
  ClipboardPaste,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { ReceiptCameraModal } from '../common/ReceiptCameraModal';

/**
 * Chuẩn hóa và làm sạch văn bản phản hồi của AI trước khi đưa vào bộ đọc SpeechSynthesis
 */
const prepareTextForSpeech = (rawText: string): string => {
  if (!rawText) return '';
  return rawText
    // Bỏ hàng tiêu đề hoặc dòng kẻ bảng Markdown |---|---|
    .replace(/\|[^\n]+\|/g, ' ')
    .replace(/[-:]{3,}/g, ' ')
    // Chuẩn hóa ký hiệu tiền tệ sang từ ngữ để phát âm chuẩn tiếng Việt
    .replace(/(\d+[\d.,]*)\s*₫/g, '$1 đồng')
    .replace(/(\d+[\d.,]*)\s*đ/gi, '$1 đồng')
    .replace(/(\d+[\d.,]*)\s*tr\b/gi, '$1 triệu')
    .replace(/(\d+[\d.,]*)\s*k\b/gi, '$1 nghìn')
    // Bỏ định dạng Markdown: tiêu đề, in đậm, in nghiêng, gạch đầu dòng, link
    .replace(/#{1,6}\s*/g, '')
    .replace(/[*_~`]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^[*\-+]\s+/gm, '')
    // Bỏ emoji và các icon đồ họa
    .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '')
    // Rút gọn khoảng trắng thừa
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 800);
};

/**
 * Chia văn bản thành các câu ngắn (dưới 160 ký tự) để phát qua bộ phát âm thanh chuẩn Tiếng Việt mượt mà
 */
const splitTextIntoSentences = (text: string, maxLen = 160): string[] => {
  const rawSentences = text
    .split(/(?<=[.?!;\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let currentChunk = '';

  for (const sentence of rawSentences) {
    if ((currentChunk + ' ' + sentence).trim().length <= maxLen) {
      currentChunk = (currentChunk + ' ' + sentence).trim();
    } else {
      if (currentChunk) chunks.push(currentChunk);
      if (sentence.length <= maxLen) {
        currentChunk = sentence;
      } else {
        const words = sentence.split(' ');
        currentChunk = '';
        for (const w of words) {
          if ((currentChunk + ' ' + w).trim().length <= maxLen) {
            currentChunk = (currentChunk + ' ' + w).trim();
          } else {
            if (currentChunk) chunks.push(currentChunk);
            currentChunk = w;
          }
        }
      }
    }
  }
  if (currentChunk) chunks.push(currentChunk);
  return chunks.slice(0, 8);
};

interface AIAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AIAssistantModal: React.FC<AIAssistantModalProps> = ({ isOpen, onClose }) => {
  const {
    user,
    accounts,
    transactions,
    categories,
    budgets,
    savingsGoals,
    debts,
    recurringItems,
    createTransaction,
    showToast,
  } = useFinancial();

  useModalEscape(onClose, isOpen);

  const [activeTab, setActiveTab] = useState<'quick_add' | 'chat'>('quick_add');

  // Chat states
  const [messages, setMessages] = useState<AIChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content: `Xin chào **${user.fullName || 'bạn'}**! 👋 Tôi là **Trợ lý tài chính** của MoneyFlow. Bạn có thể hỏi tôi về tình hình thu chi, ngân sách, hoặc chạm micro để nói.`,
      timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [inputMessage, setInputMessage] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Quick Add Natural Language states
  const [quickAddText, setQuickAddText] = useState('');
  const [isParsingQuickAdd, setIsParsingQuickAdd] = useState(false);
  const [parsedPreview, setParsedPreview] = useState<ParsedTransactionAI | null>(null);
  const [isScanningReceipt, setIsScanningReceipt] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // API Key Settings toggle
  const [showApiKeySetting, setShowApiKeySetting] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [isTestingKey, setIsTestingKey] = useState(false);
  const [hasKey, setHasKey] = useState(aiService.hasApiKey());

  // Voice Recognition & Speech Synthesis States
  const [isListeningChat, setIsListeningChat] = useState(false);
  const [isListeningQuickAdd, setIsListeningQuickAdd] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const activeUtteranceRef = useRef<any>(null);
  const activeRecognitionRef = useRef<any>(null);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const cancelSpeechQueueRef = useRef<(() => void) | null>(null);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);

  // Dừng toàn bộ âm thanh đọc (cả Audio online lẫn SpeechSynthesis)
  const stopAllSpeech = () => {
    if (cancelSpeechQueueRef.current) {
      try {
        cancelSpeechQueueRef.current();
      } catch {}
      cancelSpeechQueueRef.current = null;
    }
    if (currentAudioRef.current) {
      try {
        currentAudioRef.current.pause();
        currentAudioRef.current.src = '';
      } catch {}
      currentAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    setSpeakingMessageId(null);
    activeUtteranceRef.current = null;
  };

  // Preload TTS voices & listen to voiceschanged event
  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const loadVoices = () => {
        try {
          const list = window.speechSynthesis.getVoices();
          if (list && list.length > 0) {
            setAvailableVoices(list);
          }
        } catch {}
      };
      loadVoices();
      window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
      return () => {
        window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
      };
    }
  }, []);

  // Receipt Scanner Camera Modal
  const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);

  // Auto-Save Preference & Countdown States
  const [autoSaveEnabled, setAutoSaveEnabled] = useState<boolean>(() => {
    return localStorage.getItem('moneyflow_ai_auto_save') !== 'false';
  });
  const [countdown, setCountdown] = useState<number | null>(null);
  const countdownTimerRef = useRef<any>(null);

  // Chat Voice Auto-Send 10s Countdown States
  const [chatCountdown, setChatCountdown] = useState<number | null>(null);
  const chatCountdownTimerRef = useRef<any>(null);
  const pendingVoiceChatTextRef = useRef<string>('');

  const cancelChatCountdown = () => {
    if (chatCountdownTimerRef.current) {
      clearInterval(chatCountdownTimerRef.current);
      chatCountdownTimerRef.current = null;
    }
    setChatCountdown(null);
    pendingVoiceChatTextRef.current = '';
  };

  const startChatSendCountdown = (text: string) => {
    cancelChatCountdown();
    pendingVoiceChatTextRef.current = text;
    setChatCountdown(10);
    chatCountdownTimerRef.current = setInterval(() => {
      setChatCountdown((prev) => {
        if (prev === null || prev <= 1) {
          if (chatCountdownTimerRef.current) {
            clearInterval(chatCountdownTimerRef.current);
            chatCountdownTimerRef.current = null;
          }
          const textToSend = pendingVoiceChatTextRef.current;
          pendingVoiceChatTextRef.current = '';
          if (textToSend.trim()) {
            handleSendMessage(textToSend.trim());
          }
          return null;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const toggleAutoSave = () => {
    const nextVal = !autoSaveEnabled;
    setAutoSaveEnabled(nextVal);
    localStorage.setItem('moneyflow_ai_auto_save', String(nextVal));
    if (!nextVal && countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      setCountdown(null);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setHasKey(aiService.hasApiKey());
      setApiKeyInput(aiService.getApiKey());
    } else {
      // Khi đóng modal thì dừng đọc âm thanh và hủy đếm ngược
      stopAllSpeech();
      cancelChatCountdown();
    }
  }, [isOpen]);

  // Cleanup speech on unmount
  useEffect(() => {
    return () => {
      if (activeRecognitionRef.current) {
        try {
          activeRecognitionRef.current.abort();
        } catch {}
      }
      stopAllSpeech();
      cancelChatCountdown();
    };
  }, []);

  // Scroll to bottom when messages update
  useEffect(() => {
    if (activeTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isThinking, activeTab]);

  // Send Chat Message
  const handleSendMessage = async (textToSend?: string) => {
    cancelChatCountdown();
    const query = (textToSend || inputMessage).trim();
    if (!query || isThinking) return;

    const userMsg: AIChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: query,
      timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputMessage('');
    setIsThinking(true);

    try {
      const historyFormatted = messages
        .filter((m) => m.id !== 'welcome')
        .slice(-6)
        .map((m) => ({
          role: m.role === 'user' ? ('user' as const) : ('model' as const),
          text: m.content,
        }));

      const reply = await aiService.askFinancialAdvisor(query, historyFormatted, {
        userName: user.fullName || 'bạn',
        accounts,
        transactions,
        categories,
        budgets,
        goals: savingsGoals,
        debts,
        recurringItems,
      });

      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          role: 'assistant',
          content: reply,
          timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          role: 'assistant',
          content: `⚠️ Có lỗi: ${err?.message || 'Không rõ'}. Hãy thử lại nhé!`,
          timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setIsThinking(false);
    }
  };

  // Confirm Save Parsed Transaction
  const handleConfirmAddTransaction = (data: ParsedTransactionAI) => {
    if (!data.amount || data.amount <= 0) {
      showToast('Số tiền không hợp lệ!', 'error');
      return;
    }

    if (data.type === 'expense' || data.type === 'transfer') {
      const targetAcc = accounts.find((a) => a.id === data.accountId);
      if (targetAcc && (targetAcc.balance <= 0 || data.amount > targetAcc.balance)) {
        if (countdownTimerRef.current) {
          clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
        }
        setCountdown(null);
        showToast(
          `🚫 "${targetAcc.name}" chỉ còn ${formatVND(targetAcc.balance)}, không đủ thanh toán ${formatVND(data.amount)}! Vui lòng đổi sang tài khoản khác.`,
          'error'
        );
        return;
      }
    }

    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdown(null);

    createTransaction({
      type: data.type,
      amount: data.amount,
      date: data.date || getLocalDateString(),
      categoryId: data.categoryId,
      accountId: data.accountId,
      toAccountId: data.toAccountId,
      paymentMethod: data.paymentMethod,
      note: data.note,
    });

    try {
      confetti({ particleCount: 70, spread: 60, origin: { y: 0.7 } });
    } catch {}

    showToast(`Đã tự động lưu ${formatVND(data.amount)} (${data.note}) thành công! ⚡`, 'success');
    setParsedPreview(null);
    setQuickAddText('');
  };

  // Countdown timer effect for Auto-Save
  useEffect(() => {
    if (parsedPreview && autoSaveEnabled && parsedPreview.amount > 0) {
      setCountdown(10);
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = setInterval(() => {
        setCountdown((prev) => {
          if (prev === null || prev <= 1) {
            clearInterval(countdownTimerRef.current);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
      setCountdown(null);
    }

    return () => {
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    };
  }, [parsedPreview, autoSaveEnabled]);

  // Trigger auto-save when countdown reaches 0
  useEffect(() => {
    if (countdown === 0 && parsedPreview) {
      handleConfirmAddTransaction(parsedPreview);
    }
  }, [countdown, parsedPreview]);

  // Cancel timer if modal is closed
  useEffect(() => {
    if (!isOpen) {
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
      setCountdown(null);
      setParsedPreview(null);
    }
  }, [isOpen]);

  // Toggle Voice Recognition in Tab 1 (Chat)
  const toggleVoiceChat = () => {
    if (isListeningChat) {
      if (activeRecognitionRef.current) {
        try {
          activeRecognitionRef.current.stop();
        } catch {}
      }
      setIsListeningChat(false);
      return;
    }

    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Trình duyệt chưa hỗ trợ nhận diện giọng nói. Bạn vui lòng mở bằng Chrome hoặc Edge nhé!', 'error');
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = 'vi-VN';
      rec.continuous = false;
      rec.interimResults = true;

      let spokenChat = '';
      rec.onstart = () => {
        setIsListeningChat(true);
        spokenChat = '';
      };
      rec.onresult = (event: any) => {
        const transcript = Array.from(event.results)
          .map((res: any) => res[0].transcript)
          .join('');
        if (transcript) {
          spokenChat = transcript;
          setInputMessage(transcript);
        }
      };
      rec.onerror = (event: any) => {
        if (event.error === 'not-allowed') {
          showToast('Vui lòng cấp quyền Micro trên trình duyệt để nói!', 'error');
        }
        setIsListeningChat(false);
      };
      rec.onend = () => {
        setIsListeningChat(false);
        if (spokenChat.trim()) {
          setInputMessage(spokenChat.trim());
          // Cho 10 giây đếm ngược để người dùng kịp nhìn và sửa nếu cần trước khi tự gửi
          startChatSendCountdown(spokenChat.trim());
        }
      };

      activeRecognitionRef.current = rec;
      rec.start();
    } catch (err: any) {
      showToast('Không thể bật micro: ' + (err?.message || 'Lỗi'), 'error');
      setIsListeningChat(false);
    }
  };

  // Toggle Voice Recognition in Tab 2 (Quick Add)
  const toggleVoiceQuickAdd = () => {
    if (isListeningQuickAdd) {
      if (activeRecognitionRef.current) {
        try {
          activeRecognitionRef.current.stop();
        } catch {}
      }
      setIsListeningQuickAdd(false);
      return;
    }

    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Trình duyệt chưa hỗ trợ nhận diện giọng nói. Bạn vui lòng mở bằng Chrome hoặc Edge nhé!', 'error');
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = 'vi-VN';
      rec.continuous = false;
      rec.interimResults = true;

      rec.onstart = () => {
        setIsListeningQuickAdd(true);
        setQuickAddText('');
        setParsedPreview(null);
        if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
        setCountdown(null);
      };

      let finalSpokenText = '';
      rec.onresult = (event: any) => {
        const transcript = Array.from(event.results)
          .map((res: any) => res[0].transcript)
          .join('');
        if (transcript) {
          finalSpokenText = transcript;
          setQuickAddText(transcript);
        }
      };

      rec.onerror = (event: any) => {
        if (event.error === 'not-allowed') {
          showToast('Vui lòng cấp quyền Micro trên trình duyệt để nói!', 'error');
        }
        setIsListeningQuickAdd(false);
      };

      rec.onend = () => {
        setIsListeningQuickAdd(false);
        if (finalSpokenText.trim()) {
          setIsParsingQuickAdd(true);
          aiService
            .parseNaturalLanguageTransaction(finalSpokenText.trim(), categories, accounts)
            .then((parsed) => {
              setParsedPreview(parsed);
            })
            .catch(() => {
              showToast('Không thể phân tích câu nói. Hãy thử lại!', 'error');
            })
            .finally(() => setIsParsingQuickAdd(false));
        }
      };

      activeRecognitionRef.current = rec;
      rec.start();
    } catch (err: any) {
      showToast('Không thể bật micro: ' + (err?.message || 'Lỗi'), 'error');
      setIsListeningQuickAdd(false);
    }
  };

  // Text to speech helper (Tích hợp Dual-Engine: Google TTS Online chuẩn Tiếng Việt + Fallback SpeechSynthesis)
  const handleSpeakText = (messageId: string, text: string) => {
    // Nếu đang phát tin nhắn này thì bấm là Dừng lại
    if (speakingMessageId === messageId) {
      stopAllSpeech();
      return;
    }

    // Dừng mọi âm thanh đang dở trước đó
    stopAllSpeech();

    const cleanText = prepareTextForSpeech(text);
    if (!cleanText) {
      showToast('Không có nội dung văn bản để đọc.', 'info');
      return;
    }

    const chunks = splitTextIntoSentences(cleanText, 180);
    if (chunks.length === 0) {
      showToast('Không có nội dung văn bản để đọc.', 'info');
      return;
    }

    // Đánh dấu ngay tin nhắn này đang phát để nút lập tức chuyển sang "Dừng đọc"
    setSpeakingMessageId(messageId);

    const PLAYBACK_SPEED = 1.2; // Tốc độ đọc nhanh hơn một chút theo yêu cầu (nhanh nhẹn, tự nhiên, không bị lê thê)

    let currentChunkIndex = 0;
    let isCancelled = false;

    // TẢI TRƯỚC (PRELOAD) TẤT CẢ CÁC ĐOẠN ÂM THANH SONG SONG
    // Khi câu 1 đang phát thì câu 2, 3 đã được tải xong vào bộ nhớ đệm, chuyển câu mượt mà 0ms độ trễ!
    const audioElements = chunks.map((chunk) => {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=${encodeURIComponent(chunk)}`;
      const aud = document.createElement('audio');
      aud.setAttribute('referrerpolicy', 'no-referrer');
      aud.preload = 'auto';
      aud.playbackRate = PLAYBACK_SPEED;
      aud.defaultPlaybackRate = PLAYBACK_SPEED;
      aud.src = url;
      aud.onplay = () => {
        aud.playbackRate = PLAYBACK_SPEED;
      };
      return aud;
    });

    cancelSpeechQueueRef.current = () => {
      isCancelled = true;
      audioElements.forEach((aud) => {
        try {
          aud.pause();
          aud.src = '';
        } catch {}
      });
    };

    // Bộ phát tuần tự từng câu qua Audio Online (100% chạy trên mọi máy tính và điện thoại)
    const playNextChunk = () => {
      if (isCancelled || currentChunkIndex >= audioElements.length) {
        setSpeakingMessageId(null);
        currentAudioRef.current = null;
        cancelSpeechQueueRef.current = null;
        return;
      }

      const audio = audioElements[currentChunkIndex];
      currentChunkIndex++;
      currentAudioRef.current = audio;

      audio.onended = () => {
        if (!isCancelled) {
          playNextChunk();
        }
      };

      audio.onerror = (e) => {
        console.warn('Google TTS audio chunk error:', e);
        if (currentChunkIndex >= audioElements.length) {
          fallbackSpeechSynthesis();
        } else {
          playNextChunk();
        }
      };

      audio.play().catch((playErr) => {
        console.warn('Audio play() error, trying fallback:', playErr);
        fallbackSpeechSynthesis();
      });
    };

    // Fallback: Sử dụng SpeechSynthesis cục bộ của trình duyệt nếu mất mạng
    const fallbackSpeechSynthesis = () => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setSpeakingMessageId(null);
        showToast('Không thể phát âm thanh. Vui lòng kiểm tra loa máy tính nhé!', 'error');
        return;
      }

      try {
        window.speechSynthesis.cancel();
        window.speechSynthesis.resume();
        const utterance = new SpeechSynthesisUtterance(cleanText);
        utterance.rate = PLAYBACK_SPEED;

        const voices = availableVoices.length > 0 ? availableVoices : window.speechSynthesis.getVoices();
        const viVoice = voices.find(
          (v) =>
            v.lang.toLowerCase() === 'vi-vn' ||
            v.lang.toLowerCase().startsWith('vi') ||
            v.name.toLowerCase().includes('vietnam') ||
            v.name.toLowerCase().includes('tiếng việt')
        );
        if (viVoice) {
          utterance.voice = viVoice;
          utterance.lang = viVoice.lang;
        } else if (voices.length > 0) {
          utterance.voice = voices[0];
        } else {
          utterance.lang = 'vi-VN';
        }

        utterance.onend = () => {
          setSpeakingMessageId(null);
          activeUtteranceRef.current = null;
        };

        utterance.onerror = () => {
          setSpeakingMessageId(null);
          activeUtteranceRef.current = null;
        };

        activeUtteranceRef.current = utterance;
        window.speechSynthesis.speak(utterance);
      } catch {
        setSpeakingMessageId(null);
        showToast('Không thể phát âm thanh. Bạn vui lòng kiểm tra âm lượng máy nhé!', 'error');
      }
    };

    playNextChunk();
  };

  // Save API Key handler
  const handleSaveApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsTestingKey(true);
    const testResult = await aiService.testConnection(apiKeyInput.trim());
    setIsTestingKey(false);

    if (testResult.success) {
      aiService.setApiKey(apiKeyInput.trim());
      setHasKey(true);
      setShowApiKeySetting(false);
      showToast('Đã kích hoạt Google Gemini 3.5 Flash thành công! 🎉', 'success');
    } else {
      showToast(testResult.message, 'error');
    }
  };

  // Quick Add Parse
  const handleQuickAddParse = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!quickAddText.trim() || isParsingQuickAdd) return;

    setIsParsingQuickAdd(true);
    try {
      const parsed = await aiService.parseNaturalLanguageTransaction(
        quickAddText.trim(),
        categories,
        accounts
      );
      setParsedPreview(parsed);
    } catch {
      showToast('Không thể bóc tách nội dung câu nói.', 'error');
    } finally {
      setIsParsingQuickAdd(false);
    }
  };

  // Receipt Scanner trigger
  const handleTriggerReceiptUpload = () => {
    if (!aiService.hasApiKey()) {
      setShowApiKeySetting(true);
      showToast('Tính năng quét ảnh hóa đơn yêu cầu Google Gemini API Key. Bạn vui lòng dán key miễn phí để sử dụng nhé!', 'info');
      return;
    }
    setIsCameraModalOpen(true);
  };

  // Process captured/selected receipt base64
  const handleCaptureReceipt = async (base64Data: string, mimeType: string = 'image/jpeg') => {
    setIsScanningReceipt(true);
    showToast('Đang quét và bóc tách hóa đơn bằng Gemini AI... 🔍', 'info');

    try {
      const parsed = await aiService.parseReceiptImage(
        base64Data,
        mimeType,
        categories,
        accounts
      );
      setParsedPreview(parsed);
      setQuickAddText(`[Hóa đơn] ${parsed.note} - ${formatVND(parsed.amount)}`);
      showToast(`Đã nhận diện: ${parsed.note} (${formatVND(parsed.amount)}) ✨`, 'success');
      setIsCameraModalOpen(false);
    } catch (err: any) {
      showToast(err?.message || 'Không thể đọc hóa đơn này. Hãy thử ảnh rõ hơn!', 'error');
    } finally {
      setIsScanningReceipt(false);
    }
  };

  // Receipt Image file change
  const handleReceiptFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    e.target.value = '';

    if (file.size > 10 * 1024 * 1024) {
      showToast('Ảnh quá lớn (tối đa 10MB). Vui lòng chọn ảnh nhỏ hơn!', 'error');
      return;
    }

    setIsScanningReceipt(true);
    showToast('Đang quét và bóc tách hóa đơn bằng Gemini AI... 🔍', 'info');

    try {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64 = reader.result as string;
          const parsed = await aiService.parseReceiptImage(
            base64,
            file.type || 'image/jpeg',
            categories,
            accounts
          );
          setParsedPreview(parsed);
          setQuickAddText(`[Hóa đơn] ${parsed.note} - ${formatVND(parsed.amount)}`);
          showToast(`Đã nhận diện: ${parsed.note} (${formatVND(parsed.amount)}) ✨`, 'success');
        } catch (err: any) {
          showToast(err?.message || 'Không thể đọc hóa đơn này. Hãy thử ảnh rõ hơn!', 'error');
        } finally {
          setIsScanningReceipt(false);
        }
      };
      reader.onerror = () => {
        showToast('Lỗi khi đọc tệp ảnh!', 'error');
        setIsScanningReceipt(false);
      };
      reader.readAsDataURL(file);
    } catch {
      setIsScanningReceipt(false);
      showToast('Có lỗi xảy ra khi tải ảnh lên.', 'error');
    }
  };

  // Paste bank SMS / notification
  const handlePasteFromClipboard = async () => {
    try {
      if (!navigator.clipboard?.readText) {
        showToast('Trình duyệt chưa hỗ trợ đọc clipboard tự động. Bạn hãy dán (Ctrl+V) vào ô nhập nhé!', 'info');
        return;
      }
      const text = await navigator.clipboard.readText();
      if (!text || !text.trim()) {
        showToast('Bộ nhớ tạm (Clipboard) đang trống! Hãy copy tin nhắn ngân hàng rồi bấm lại.', 'info');
        return;
      }
      setQuickAddText(text.trim());
      setIsParsingQuickAdd(true);
      showToast('Đang phân tích tin nhắn ngân hàng... ⚡', 'info');
      try {
        const parsed = await aiService.parseNaturalLanguageTransaction(text.trim(), categories, accounts);
        setParsedPreview(parsed);
        showToast(`Đã nhận diện: ${parsed.note} (${formatVND(parsed.amount)}) ✨`, 'success');
      } catch {
        showToast('Không thể phân tích nội dung này.', 'error');
      } finally {
        setIsParsingQuickAdd(false);
      }
    } catch {
      showToast('Vui lòng cho phép quyền truy cập Clipboard hoặc dán (Ctrl+V) trực tiếp vào ô nhập!', 'info');
    }
  };

  const quickPrompts = [
    'Tháng này chi tiêu thế nào?',
    'Làm sao tiết kiệm 20% thu nhập?',
    'Ai đang nợ tiền tôi?',
  ];

  const quickAddExamples = [
    'Ăn phở 45k ví điện tử',
    'VCB: -85,000VND. ND: Cafe',
    'Đổ xăng 70k tiền mặt',
    'Nhận lương 15tr',
  ];

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden animate-in fade-in duration-200">
      <div className="relative w-full sm:max-w-lg md:max-w-xl bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl shadow-2xl border-t sm:border border-slate-200/80 dark:border-slate-800 flex flex-col h-[90dvh] sm:h-[84vh] max-h-[720px] overflow-hidden animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200">
        
        {/* Compact Top Header */}
        <div className="px-4 py-3 bg-gradient-to-r from-blue-600 via-indigo-600 to-indigo-700 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-xl bg-white/20 backdrop-blur-md flex items-center justify-center shadow-inner">
              <Sparkles className="w-4 h-4 text-amber-300" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h3 className="text-sm sm:text-base font-bold tracking-tight">Trợ lý tài chính</h3>
                <span className="inline-flex items-center gap-1 text-3xs font-semibold px-2 py-0.5 rounded-full bg-emerald-400/20 text-emerald-200 border border-emerald-300/30">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  Sẵn sàng
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center space-x-1">
            <button
              type="button"
              onClick={() => setShowApiKeySetting(!showApiKeySetting)}
              className="p-1.5 text-white/80 hover:text-white hover:bg-white/15 rounded-xl transition-colors cursor-pointer"
              title="Cài đặt API Key"
            >
              <Key className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-white/80 hover:text-white hover:bg-white/15 rounded-xl transition-colors cursor-pointer"
              title="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Quick API Key Drawer */}
        {showApiKeySetting && (
          <div className="p-3 bg-slate-900 text-white border-b border-slate-800 text-xs animate-in slide-in-from-top duration-150 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-amber-400 flex items-center gap-1.5">
                <Key className="w-3.5 h-3.5" />
                Google Gemini API Key
              </span>
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-3xs text-blue-400 hover:underline flex items-center gap-0.5"
              >
                <span>Lấy key miễn phí</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
            <form onSubmit={handleSaveApiKey} className="flex items-center gap-2">
              <input
                type="password"
                placeholder="Dán API Key..."
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                className="flex-1 px-3 py-1.5 text-xs bg-slate-800 border border-slate-700 rounded-xl text-white font-mono"
              />
              <button
                type="submit"
                disabled={isTestingKey}
                className="px-3 py-1.5 text-xs font-bold bg-blue-600 hover:bg-blue-500 rounded-xl transition-colors shrink-0"
              >
                {isTestingKey ? <RotateCcw className="w-3 h-3 animate-spin" /> : 'Lưu'}
              </button>
            </form>
          </div>
        )}

        {/* Sleek Segmented Tab Switcher */}
        <div className="px-4 py-2 bg-slate-100 dark:bg-slate-800/60 border-b border-slate-200/70 dark:border-slate-800 shrink-0">
          <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-200/80 dark:bg-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => setActiveTab('quick_add')}
              className={`py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center justify-center space-x-1.5 ${
                activeTab === 'quick_add'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Nói để ghi chép</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center justify-center space-x-1.5 ${
                activeTab === 'chat'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Chat tư vấn</span>
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 flex flex-col min-h-0 bg-slate-50 dark:bg-slate-950">
          {activeTab === 'quick_add' ? (
            /* TAB 1: HERO VOICE / QUICK ADD (CLEAN & AIRY) */
            <div className="flex-1 p-4 sm:p-5 flex flex-col justify-between overflow-y-auto space-y-4">
              
              {/* Hero Voice Section */}
              <div className="flex flex-col items-center justify-center py-4 text-center space-y-3">
                <button
                  type="button"
                  onClick={toggleVoiceQuickAdd}
                  className={`w-20 h-20 sm:w-24 sm:h-24 rounded-full flex flex-col items-center justify-center transition-all cursor-pointer shadow-xl ${
                    isListeningQuickAdd
                      ? 'bg-rose-600 text-white animate-pulse ring-8 ring-rose-400/40 scale-105'
                      : 'bg-gradient-to-tr from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white hover:scale-105 active:scale-95 shadow-blue-500/30'
                  }`}
                  aria-label="Nói để ghi chép"
                >
                  {isListeningQuickAdd ? (
                    <MicOff className="w-8 h-8 sm:w-9 sm:h-9" />
                  ) : (
                    <Mic className="w-8 h-8 sm:w-9 sm:h-9 animate-bounce" />
                  )}
                </button>

                <div>
                  <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    {isListeningQuickAdd ? 'Đang lắng nghe bạn...' : 'Chạm vào Micro để nói'}
                  </h4>
                  <p className="text-2xs text-slate-400 mt-0.5">
                    {isListeningQuickAdd
                      ? 'Nói xong ngừng 1 giây để tự động lưu'
                      : 'Ví dụ: "Ăn bún bò 45k" hoặc "Đổ xăng 70k"'}
                  </p>
                </div>

                {/* Auto-save toggle */}
                <button
                  type="button"
                  onClick={toggleAutoSave}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-2xs font-medium transition-all cursor-pointer border ${
                    autoSaveEnabled
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 border-slate-200 dark:border-slate-700'
                  }`}
                  title="Bật/Tắt tự động lưu sau khi nói"
                >
                  <Zap className={`w-3 h-3 ${autoSaveEnabled ? 'text-emerald-500 fill-emerald-500' : 'text-slate-400'}`} />
                  <span>Tự động lưu: <strong>{autoSaveEnabled ? 'BẬT (10s)' : 'TẮT'}</strong></span>
                </button>

                {/* 2 Killer Features: Scan Receipt & Paste Bank SMS */}
                <div className="flex items-center justify-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleTriggerReceiptUpload}
                    disabled={isScanningReceipt}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-2xs sm:text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-blue-400 hover:text-blue-600 transition-all shadow-2xs active:scale-95 cursor-pointer disabled:opacity-60"
                    title="Chụp hoặc tải ảnh hóa đơn / bill thanh toán"
                  >
                    {isScanningReceipt ? (
                      <RotateCcw className="w-3.5 h-3.5 text-blue-600 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5 text-blue-600" />
                    )}
                    <span>{isScanningReceipt ? 'Đang đọc bill...' : 'Quét hóa đơn'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handlePasteFromClipboard}
                    disabled={isParsingQuickAdd}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-2xs sm:text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 transition-all shadow-2xs active:scale-95 cursor-pointer disabled:opacity-60"
                    title="Dán tin nhắn SMS hoặc thông báo biến động số dư ngân hàng"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Dán SMS ngân hàng</span>
                  </button>
                </div>

                {/* Hidden file input for receipt scanner */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={handleReceiptFileChange}
                />
              </div>

              {/* Text Input Row as Alternative */}
              <div className="space-y-2">
                <form onSubmit={handleQuickAddParse} className="flex items-center space-x-2">
                  <input
                    type="text"
                    placeholder="Hoặc gõ: ăn bún đậu 45k ví điện tử..."
                    value={quickAddText}
                    onChange={(e) => setQuickAddText(e.target.value)}
                    className="flex-1 px-3.5 py-2.5 text-xs sm:text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-blue-500 text-slate-800 dark:text-slate-100 shadow-2xs"
                  />
                  <button
                    type="submit"
                    disabled={!quickAddText.trim() || isParsingQuickAdd}
                    className="px-4 py-2.5 text-xs font-bold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl transition-all shadow-xs cursor-pointer shrink-0"
                  >
                    {isParsingQuickAdd ? <RotateCcw className="w-3.5 h-3.5 animate-spin" /> : 'Phân tích'}
                  </button>
                </form>

                {/* Example Quick Pills */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <span className="text-3xs text-slate-400 font-semibold shrink-0">Mẫu:</span>
                  {quickAddExamples.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      onClick={() => {
                        setQuickAddText(ex);
                        aiService
                          .parseNaturalLanguageTransaction(ex, categories, accounts)
                          .then(setParsedPreview);
                      }}
                      className="px-2.5 py-1 text-2xs bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-lg hover:border-blue-400 hover:text-blue-600 transition-colors shrink-0 cursor-pointer shadow-2xs"
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              </div>

              {/* Parsed Result Card */}
              {parsedPreview && (
                <div className="p-3.5 sm:p-4 bg-white dark:bg-slate-900 rounded-2xl border-2 border-blue-500 shadow-xl space-y-3 animate-in fade-in zoom-in-95 duration-200">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-2xs font-bold text-slate-400 uppercase block">
                        Đã nhận diện:
                      </span>
                      <h4 className="text-sm font-extrabold text-slate-800 dark:text-slate-100">
                        {parsedPreview.note}
                      </h4>
                    </div>
                    <span className="text-base sm:text-lg font-black text-rose-600 dark:text-rose-400">
                      {parsedPreview.type === 'expense' ? '-' : '+'}
                      {formatVND(parsedPreview.amount)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-2xs">
                    <div className="p-2 bg-slate-50 dark:bg-slate-800 rounded-xl">
                      <span className="text-slate-400 block font-medium">Danh mục</span>
                      <span className="font-bold text-slate-700 dark:text-slate-200 block truncate mt-0.5">
                        {parsedPreview.categoryName || 'Chung'}
                      </span>
                    </div>
                    <div className="p-2 bg-slate-50 dark:bg-slate-800 rounded-xl">
                      <span className="text-slate-400 block font-medium">Ví tiền</span>
                      <span className="font-bold text-slate-700 dark:text-slate-200 block truncate mt-0.5">
                        {parsedPreview.accountName || 'Ví mặc định'}
                      </span>
                    </div>
                  </div>

                  {/* Auto-save Countdown Notice */}
                  {countdown !== null && countdown > 0 && (
                    <div className="flex items-center justify-between px-3 py-1.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-xl text-xs text-amber-800 dark:text-amber-200 animate-pulse">
                      <span className="flex items-center gap-1.5 font-semibold">
                        <Zap className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                        Tự động lưu sau <strong className="font-black text-rose-600 dark:text-rose-400 text-sm px-1.5 py-0.5 bg-white dark:bg-slate-900 rounded-md border border-amber-200 dark:border-amber-800">{countdown}s</strong>...
                      </span>
                      <span className="text-3xs text-slate-500 dark:text-slate-400">Bấm Hủy nếu sai</span>
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
                        setCountdown(null);
                        setParsedPreview(null);
                      }}
                      className="flex-1 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer border border-slate-200 dark:border-slate-700"
                    >
                      Hủy bỏ
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
                        setCountdown(null);
                        handleConfirmAddTransaction(parsedPreview);
                      }}
                      className="flex-2 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-all shadow-md shadow-blue-500/20 active:scale-95 cursor-pointer flex items-center justify-center space-x-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{countdown !== null && countdown > 0 ? `Lưu ngay (${countdown}s)` : 'Xác nhận & Lưu'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* TAB 2: CHAT CONVERSATION */
            <div className="flex-1 flex flex-col min-h-0">
              {/* Message List */}
              <div className="flex-1 p-3.5 sm:p-4 overflow-y-auto space-y-3">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex items-start space-x-2.5 ${m.role === 'user' ? 'flex-row-reverse space-x-reverse' : ''}`}
                  >
                    <div
                      className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 shadow-2xs ${
                        m.role === 'assistant'
                          ? 'bg-gradient-to-tr from-blue-600 to-indigo-600 text-white'
                          : 'bg-slate-700 text-white'
                      }`}
                    >
                      {m.role === 'assistant' ? <Bot className="w-3.5 h-3.5" /> : <User className="w-3.5 h-3.5" />}
                    </div>

                    <div
                      className={`max-w-[85%] rounded-2xl p-3 text-xs sm:text-sm leading-relaxed shadow-xs ${
                        m.role === 'user'
                          ? 'bg-blue-600 text-white rounded-tr-none'
                          : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border border-slate-200/80 dark:border-slate-800 rounded-tl-none whitespace-pre-wrap'
                      }`}
                    >
                      <div className="font-normal">{m.content}</div>

                      {/* Speaker button to listen to AI response */}
                      {m.role === 'assistant' && (
                        <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSpeakText(m.id, m.content);
                            }}
                            className={`text-2xs px-2.5 py-1 rounded-lg flex items-center gap-1.5 cursor-pointer font-semibold transition-all ${
                              speakingMessageId === m.id
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 ring-1 ring-amber-400 shadow-xs animate-pulse'
                                : 'text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-800'
                            }`}
                            title={speakingMessageId === m.id ? 'Bấm để dừng đọc' : 'AI đọc câu trả lời này cho bạn nghe'}
                          >
                            {speakingMessageId === m.id ? (
                              <>
                                <VolumeX className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                <span>Dừng đọc</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Nghe đọc</span>
                              </>
                            )}
                          </button>
                          <span className="text-3xs opacity-50 text-slate-400">{m.timestamp}</span>
                        </div>
                      )}

                      {m.role === 'user' && (
                        <span className="block text-3xs mt-1 opacity-60 text-right text-white">
                          {m.timestamp}
                        </span>
                      )}
                    </div>
                  </div>
                ))}

                {isThinking && (
                  <div className="flex items-start space-x-2.5">
                    <div className="w-7 h-7 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                      <Bot className="w-3.5 h-3.5" />
                    </div>
                    <div className="bg-white dark:bg-slate-900 rounded-2xl rounded-tl-none p-3 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-500 flex items-center space-x-2 shadow-xs">
                      <div className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-ping" />
                      <span>Đang suy nghĩ...</span>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Quick Prompts Bar */}
              {messages.length <= 2 && (
                <div className="px-3 py-1.5 border-t border-slate-200/70 dark:border-slate-800 bg-white/70 dark:bg-slate-900/70 overflow-x-auto flex items-center space-x-1.5 shrink-0">
                  <span className="text-3xs font-bold text-slate-400 uppercase tracking-wider shrink-0">
                    Gợi ý:
                  </span>
                  {quickPrompts.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => handleSendMessage(q)}
                      className="px-2 py-0.5 text-2xs font-semibold rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-blue-400 hover:text-blue-600 transition-colors shrink-0 whitespace-nowrap cursor-pointer shadow-2xs"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}

              {/* Chat Input Bar */}
              <div className="p-3 bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 shrink-0 space-y-1.5">
                {isListeningChat && (
                  <div className="flex items-center justify-between px-3 py-1 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl text-xs text-rose-700 dark:text-rose-300 animate-pulse">
                    <span className="flex items-center gap-1.5">
                      <Mic className="w-3 h-3 text-rose-600 animate-ping" />
                      <strong>Đang nghe...</strong> Nói xong hệ thống sẽ tự động gửi
                    </span>
                    <button
                      type="button"
                      onClick={toggleVoiceChat}
                      className="text-3xs font-bold underline cursor-pointer"
                    >
                      Dừng
                    </button>
                  </div>
                )}

                {/* 10s Countdown Notice when Voice Input Ends */}
                {chatCountdown !== null && chatCountdown > 0 && (
                  <div className="flex items-center justify-between px-3 py-1.5 mb-2 bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-blue-950/40 dark:to-indigo-950/40 border border-blue-200 dark:border-blue-800 rounded-xl text-xs text-blue-900 dark:text-blue-100 shadow-xs animate-in fade-in slide-in-from-bottom-2 duration-200">
                    <div className="flex items-center gap-2">
                      <div className="w-2.5 h-2.5 rounded-full bg-blue-600 animate-ping shrink-0" />
                      <span className="text-2xs sm:text-xs">
                        Tự động gửi sau <strong className="px-1.5 py-0.5 font-black text-white bg-blue-600 rounded-md text-xs">{chatCountdown}s</strong>...
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={cancelChatCountdown}
                        className="px-2 py-0.5 text-3xs sm:text-2xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer border border-slate-200 dark:border-slate-700"
                      >
                        Hủy để sửa
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const text = inputMessage.trim() || pendingVoiceChatTextRef.current;
                          cancelChatCountdown();
                          if (text) handleSendMessage(text);
                        }}
                        className="px-2.5 py-0.5 text-3xs sm:text-2xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer shadow-xs"
                      >
                        Gửi ngay
                      </button>
                    </div>
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    cancelChatCountdown();
                    handleSendMessage();
                  }}
                  className="flex items-center space-x-1.5"
                >
                  <input
                    type="text"
                    placeholder="Hỏi về thu chi, ngân sách, số dư..."
                    value={inputMessage}
                    onChange={(e) => {
                      setInputMessage(e.target.value);
                      cancelChatCountdown();
                    }}
                    disabled={isThinking}
                    className="flex-1 px-3.5 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-blue-500 text-slate-800 dark:text-slate-100"
                  />

                  {/* Mic Button */}
                  <button
                    type="button"
                    onClick={toggleVoiceChat}
                    className={`p-2 rounded-xl transition-all cursor-pointer shrink-0 ${
                      isListeningChat
                        ? 'bg-rose-600 text-white animate-pulse shadow-md'
                        : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                    title="Nói bằng giọng nói"
                  >
                    {isListeningChat ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>

                  <button
                    type="submit"
                    disabled={!inputMessage.trim() || isThinking}
                    className="p-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl transition-all shadow-md shadow-blue-500/20 active:scale-95 cursor-pointer shrink-0"
                    title="Gửi"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      </div>

      <ReceiptCameraModal
        isOpen={isCameraModalOpen}
        onClose={() => setIsCameraModalOpen(false)}
        onCapture={handleCaptureReceipt}
        isScanning={isScanningReceipt}
      />
    </div>,
    document.body
  );
};
