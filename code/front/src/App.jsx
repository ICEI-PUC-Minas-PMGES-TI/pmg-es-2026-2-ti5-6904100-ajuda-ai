import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { ToastProvider } from './components/Toast';
import RolarAoTopo from './components/RolarAoTopo';
import LoginPage from './pages/LoginPage';
import FeedPage from './pages/FeedPage';
import AlunoLayout from './pages/aluno/AlunoLayout';
import ConfiguracoesAlunoPage from './pages/aluno/ConfiguracoesAlunoPage';
import EditarCandidaturaPage from './pages/aluno/EditarCandidaturaPage';
import AtividadeNotificadaPage from './pages/aluno/AtividadeNotificadaPage';
import ConquistasAlunoPage from './pages/aluno/ConquistasAlunoPage';
import HistoricoPage from './pages/aluno/HistoricoPage';
import InicioAlunoPage from './pages/aluno/InicioAlunoPage';
import LojinhaPage from './pages/aluno/LojinhaPage';
import PadrinhoPage from './pages/aluno/PadrinhoPage';
import PerfilEditarPage from './pages/aluno/PerfilEditarPage';
import PerfilAlunoPage from './pages/aluno/PerfilAlunoPage';
import StatusCandidaturaPage from './pages/aluno/StatusCandidaturaPage';
import ChatPage from './pages/aluno/ChatPage';
import QaGamificacaoPage from './pages/aluno/QaGamificacaoPage';
import CadastroPage from './pages/cadastro/CadastroPage';
import CandidaturasPage from './pages/coordenacao/CandidaturasPage';
import RedirectCadastros from './pages/coordenacao/RedirectCadastros';
import ComunicadosPage from './pages/coordenacao/ComunicadosPage';
import ConfiguracoesPage from './pages/coordenacao/ConfiguracoesPage';
import CoordLayout from './pages/coordenacao/CoordLayout';
import DashboardPage from './pages/coordenacao/DashboardPage';
import EventosPage from './pages/coordenacao/EventosPage';
import FormularioRespostasPage from './pages/coordenacao/FormularioRespostasPage';
import FormulariosPage from './pages/coordenacao/FormulariosPage';
import MatchingPage from './pages/coordenacao/MatchingPage';
import MatchingManualPage from './pages/coordenacao/MatchingManualPage';
import ConquistasPage from './pages/coordenacao/ConquistasPage';
import MissoesPage from './pages/coordenacao/MissoesPage';
import ProgramasPage from './pages/coordenacao/ProgramasPage';
import PucStopsPage from './pages/coordenacao/PucStopsPage';
import RecompensasPage from './pages/coordenacao/RecompensasPage';
import ResgatesPage from './pages/coordenacao/ResgatesPage';
import XpPage from './pages/coordenacao/XpPage';
import RestaurantesPage from './pages/coordenacao/RestaurantesPage';
import UsuariosPage from './pages/coordenacao/UsuariosPage';
import RegrasXpPage from './pages/coordenacao/RegrasXpPage';
import CampusMapPage from './pages/CampusMapPage';

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <RolarAoTopo />
          <Routes>
            <Route path="/" element={<CadastroPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/auth/callback" element={<LoginPage />} />
            <Route path="/aluno" element={<AlunoLayout />}>
              <Route index element={<Navigate to="inicio" replace />} />
              <Route path="inicio" element={<InicioAlunoPage />} />
              <Route path="perfil" element={<PerfilAlunoPage />} />
              <Route path="feed" element={<FeedPage />} />
              <Route path="perfil/editar" element={<PerfilEditarPage />} />
              <Route path="candidatura" element={<StatusCandidaturaPage />} />
              <Route path="candidatura/editar" element={<EditarCandidaturaPage />} />
              <Route path="encontros/:id" element={<AtividadeNotificadaPage tipo="encontro" />} />
              <Route path="missoes" element={<AtividadeNotificadaPage tipo="missao" />} />
              <Route path="missoes/:id" element={<AtividadeNotificadaPage tipo="missao" />} />
              <Route path="resgates/:id" element={<AtividadeNotificadaPage tipo="resgate" />} />
              <Route path="padrinho" element={<PadrinhoPage />} />
              <Route path="chat" element={<ChatPage />} />
              <Route path="historico" element={<HistoricoPage />} />
              <Route path="lojinha" element={<LojinhaPage />} />
              <Route path="conquistas" element={<ConquistasAlunoPage />} />
              <Route path="configuracoes" element={<ConfiguracoesAlunoPage />} />
              <Route path="mapa" element={<CampusMapPage />} />
              <Route path="testes-gamificacao" element={<QaGamificacaoPage />} />
            </Route>
            <Route path="/coordenacao" element={<CoordLayout />}>
              <Route index element={<DashboardPage />} />
              <Route path="feed" element={<FeedPage coordenacao />} />
              <Route path="cadastros" element={<RedirectCadastros />} />
              <Route path="candidaturas" element={<CandidaturasPage />} />
              <Route path="matching" element={<MatchingPage />} />
              <Route path="usuarios" element={<UsuariosPage />} />
              <Route path="regras-xp" element={<RegrasXpPage />} />
              <Route path="programas" element={<ProgramasPage />} />
              <Route path="matching/manual" element={<MatchingManualPage />} />
              <Route path="formularios" element={<FormulariosPage />} />
              <Route path="formularios/respostas" element={<FormularioRespostasPage />} />
              <Route path="pucstops" element={<PucStopsPage />} />
              <Route path="lojinha" element={<RecompensasPage />} />
              <Route path="resgates" element={<ResgatesPage />} />
              <Route path="xp" element={<XpPage />} />
              <Route path="missoes" element={<MissoesPage />} />
              <Route path="conquistas" element={<ConquistasPage />} />
              <Route path="eventos" element={<EventosPage />} />
              <Route path="restaurantes" element={<RestaurantesPage />} />
              <Route path="comunicados" element={<ComunicadosPage />} />
              <Route path="configuracoes" element={<ConfiguracoesPage />} />
              <Route path="mapa" element={<CampusMapPage coordenador />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
