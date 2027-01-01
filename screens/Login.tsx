import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Mail, Lock, Eye, EyeOff } from 'lucide-react';
import { NeoButton } from '../components/NeoButton';
import { NeoInput } from '../components/NeoInput';
import { NeoCard } from '../components/NeoCard';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/ToastContext';
import { isValidEmail } from '../utils/validation';
import { springs, staggerContainer, staggerItem } from '../utils/animations';
import { useAnimations } from '../hooks/useAnimations';

export const Login: React.FC = () => {
  const { signInWithPassword, isProcessing } = useAuth();
  const { error: showError } = useToast();
  const { getVariants, getTransition } = useAnimations();
  
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [emailError, setEmailError] = useState('');

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    
    setEmailError('');
    if (!isValidEmail(email)) {
      setEmailError('Please enter a valid email address');
      return;
    }

    // Save remember me preference
    localStorage.setItem('squareone_remember_me', rememberMe.toString());

    const { error } = await signInWithPassword(email, password);
    if (error) {
      showError('Sign in failed', error.message);
    }
  };

  return (
    <div className="min-h-screen bg-neo-bg dark:bg-zinc-950 flex flex-col items-center justify-center p-6 relative overflow-hidden transition-colors duration-300">
        {/* Decorative background blob */}
        <div className="absolute -top-10 -right-10 w-64 h-64 bg-neo-green/30 rounded-full blur-3xl pointer-events-none"></div>

        <div className="w-full max-w-md relative z-10">
            <div className="mb-10 pl-4 border-l-[6px] border-black dark:border-zinc-100">
                <h1 className="text-6xl font-black uppercase leading-[0.85] tracking-tighter mb-4 dark:text-zinc-100">
                    Square<br/>
                    <span className="bg-neo-yellow px-2 inline-block border-2 border-black shadow-neo-sm transform -skew-x-6 mt-2 text-black">One</span>
                </h1>
                <div className="inline-block bg-neo-purple border-2 border-black px-3 py-1 shadow-neo-sm">
                    <span className="text-xs font-bold uppercase tracking-widest text-black">Settle Up. Stay Friends.</span>
                </div>
            </div>

            <NeoCard className="mb-8">
                <motion.form 
                  onSubmit={handleEmailLogin}
                  variants={getVariants(staggerContainer)}
                  initial="hidden"
                  animate="visible"
                >
                    <motion.div variants={getVariants(staggerItem)}>
                      <NeoInput
                        label="Enter Email"
                        type="email"
                        placeholder="friend@example.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        disabled={isProcessing}
                        error={emailError}
                        required
                      />
                    </motion.div>

                    <motion.div 
                      className="relative"
                      variants={getVariants(staggerItem)}
                    >
                      <NeoInput
                        label="Password"
                        type={showPassword ? 'text' : 'password'}
                        placeholder="Enter your password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        disabled={isProcessing}
                        required
                        className="pr-12"
                      />
                      <motion.button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-4 top-[38px] text-black dark:text-zinc-100"
                        tabIndex={-1}
                        whileHover={{ scale: 1.1 }}
                        whileTap={{ scale: 0.9 }}
                      >
                        <AnimatePresence mode="wait" initial={false}>
                          <motion.div
                            key={showPassword ? 'eyeoff' : 'eye'}
                            initial={{ rotate: -180, opacity: 0 }}
                            animate={{ rotate: 0, opacity: 1 }}
                            exit={{ rotate: 180, opacity: 0 }}
                            transition={springs.bouncy}
                          >
                            {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                          </motion.div>
                        </AnimatePresence>
                      </motion.button>
                    </motion.div>

                    <motion.div 
                      className="flex items-center gap-2 mb-6 ml-1"
                      variants={getVariants(staggerItem)}
                    >
                        <motion.button
                            type="button"
                            className={`w-6 h-6 border-2 border-black flex items-center justify-center cursor-pointer ${
                                rememberMe ? 'bg-neo-yellow shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]' : 'bg-white dark:bg-zinc-800'
                            }`}
                            onClick={() => setRememberMe(!rememberMe)}
                            whileHover={{ scale: 1.1 }}
                            whileTap={{ scale: 0.9 }}
                        >
                            <AnimatePresence>
                              {rememberMe && (
                                <motion.div
                                  initial={{ scale: 0, opacity: 0 }}
                                  animate={{ scale: 1, opacity: 1 }}
                                  exit={{ scale: 0, opacity: 0 }}
                                  transition={springs.bouncy}
                                >
                                  <Mail size={14} className="fill-black" />
                                </motion.div>
                              )}
                            </AnimatePresence>
                        </motion.button>
                        <label 
                            className="text-xs font-bold uppercase tracking-widest cursor-pointer select-none dark:text-zinc-100"
                            onClick={() => setRememberMe(!rememberMe)}
                        >
                            Remember Me
                        </label>
                    </motion.div>

                    <motion.div variants={getVariants(staggerItem)}>
                      <NeoButton fullWidth type="submit" isLoading={isProcessing} className="group">
                          {!isProcessing && (
                            <>
                              <span>Sign In</span>
                              <Lock className="fill-black group-hover:scale-110 transition-transform" />
                            </>
                          )}
                      </NeoButton>
                    </motion.div>
                </motion.form>
            </NeoCard>
        </div>
    </div>
  );
};
