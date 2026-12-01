import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import {
  api,
  encerrarSessaoCoordenacao,
  getStoredToken,
  getStoredUser,
  persistSession,
} from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => getStoredToken());
  const [usuario, setUsuario] = useState(() => getStoredUser());
  const [carregando, setCarregando] = useState(false);
  const [saindo, setSaindo] = useState(false);
  const [erroLogout, setErroLogout] = useState('');

  const aceitarSessao = useCallback((sessao) => {
    persistSession(sessao); setToken(sessao.accessToken); setUsuario(sessao.usuario);
  }, []);

  const loginDemo = useCallback(async (email) => {
    setCarregando(true);
    try {
      const sessao = await api.loginDemo(email);
      persistSession(sessao);
      setToken(sessao.accessToken);
      setUsuario(sessao.usuario);
      return sessao.usuario;
    } finally {
      setCarregando(false);
    }
  }, []);

  const logout = useCallback(async () => {
    setSaindo(true);
    setErroLogout('');
    try {
      await encerrarSessaoCoordenacao();
      if (!getStoredToken()) { setToken(null); setUsuario(null); }
      return true;
    } catch (erro) {
      setErroLogout(`Não foi possível encerrar a sessão. ${erro.message}`);
      return false;
    } finally { setSaindo(false); }
  }, []);

  const value = useMemo(
    () => ({
      token,
      usuario,
      carregando,
      saindo,
      erroLogout,
      autenticado: Boolean(token && usuario),
      ehCoordenador: usuario?.perfil === 'coordenador',
      loginDemo,
      aceitarSessao,
      logout,
    }),
    [token, usuario, carregando, saindo, erroLogout, loginDemo, logout, aceitarSessao],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider');
  return ctx;
}
