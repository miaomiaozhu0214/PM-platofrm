import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import Login from './pages/Login';
import Features from './pages/Features';
import Users from './pages/Users';
import Iterations from './pages/Iterations';
import Conflicts from './pages/Conflicts';
import Dashboard from './pages/Dashboard';
import PlatformSettings from './pages/PlatformSettings';
import LlmPromptDebug from './pages/LlmPromptDebug';
import CursorSdkDebug from './pages/CursorSdkDebug';

function App() {
  return (
    <>
      <Toaster position="top-center" />
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/product-lines" element={<Navigate to="/platform-settings?tab=product-lines" replace />} />
          <Route path="/features" element={<Features />} />
          <Route path="/iterations" element={<Iterations />} />
          <Route path="/conflicts" element={<Conflicts />} />
          <Route path="/users" element={<Users />} />
          <Route path="/platform-settings" element={<PlatformSettings />} />
          <Route path="/llm-prompt-debug" element={<LlmPromptDebug />} />
          <Route path="/cursor-sdk-debug" element={<CursorSdkDebug />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </>
  );
}

export default App;
