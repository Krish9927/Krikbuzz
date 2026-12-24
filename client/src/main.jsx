import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext.jsx';
import App from './App.jsx';
import KrikbuzzIntro from './components/KrikbuzzIntro.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <KrikbuzzIntro>
          <App />
        </KrikbuzzIntro>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
