import { Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import Home from './pages/Home';
import Strategies from './pages/Strategies';
import StrategyEditor from './pages/StrategyEditor';
import Backtesting from './pages/Backtesting';
import DemoTrading from './pages/DemoTrading';
import Journal from './pages/Journal';
import EaSettings from './pages/EaSettings';
import RiskManagement from './pages/RiskManagement';
import NotFound from './pages/NotFound';

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="strategies" element={<Strategies />} />
        <Route path="strategies/new" element={<StrategyEditor />} />
        <Route path="strategies/:id" element={<StrategyEditor />} />
        <Route path="backtesting" element={<Backtesting />} />
        <Route path="demo" element={<DemoTrading />} />
        <Route path="journal" element={<Journal />} />
        <Route path="ea-settings" element={<EaSettings />} />
        <Route path="risk" element={<RiskManagement />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
