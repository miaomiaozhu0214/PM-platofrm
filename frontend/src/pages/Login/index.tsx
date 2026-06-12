import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import toast from 'react-hot-toast';
import styles from './index.module.scss';
import { getErrorMessage } from '../../utils/errorMessage';

import logoIcon from '../../assets/login/logo.svg';
import userIcon from '../../assets/login/user.svg';
import passwordIcon from '../../assets/login/password.svg';
import arrowIcon from '../../assets/login/arrow.svg';

const Login: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const sessionExpired = Boolean(
    location.state && typeof location.state === 'object' && 'sessionExpired' in location.state
      ? (location.state as { sessionExpired?: boolean }).sessionExpired
      : false,
  );
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username || !password) {
      setError('请输入用户名和密码');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const response = await axios.post('/api/auth/login', {
        username,
        password,
      });

      if (response.data.success) {
        // Store token and user info
        localStorage.setItem('token', response.data.data.token);
        localStorage.setItem('user', JSON.stringify(response.data.data.user));
        
        // Redirect to dashboard
        navigate('/');
      } else {
        setError(response.data.error || response.data.message || '登录失败');
      }
    } catch (err) {
      console.error('Login error:', err);
      const message = getErrorMessage(err, '登录失败');
      
      if (message.includes('请联系管理员开通账户')) {
        toast.error(message);
      } else {
        setError(message);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={styles.loginPage}>
      <div className={styles.blobsLeft}>
        <div className={styles.blob1} />
        <div className={styles.blob2} />
      </div>
      
      <div className={styles.loginCard}>
        <div className={styles.logoContainer}>
          <div className={styles.logoWrapper}>
            <img src={logoIcon} className={styles.logoIcon} alt="Logo" />
          </div>
        </div>

        <div className={styles.header}>
          <div className={styles.titleWrapper}>
            <h1 className={styles.title}>产品知识库管理平台</h1>
          </div>
          <div className={styles.subtitleWrapper}>
            <p className={styles.subtitle}>登录您的账号以继续</p>
          </div>
        </div>

        <form className={styles.loginForm} onSubmit={handleLogin}>
          {sessionExpired && (
            <div className={styles.sessionHint} role="status">
              登录状态已失效（会话过期或未登录），请重新登录。
            </div>
          )}
          {error && <div className={styles.errorMessage}>{error}</div>}
          
          <div className={styles.inputGroup}>
            <div className={styles.labelWrapper}>
              <label className={styles.labelText}>用户名</label>
            </div>
            <div className={styles.inputWrapper}>
              <div className={styles.inputIconWrapper}>
                <img src={userIcon} className={styles.inputIcon} alt="User" />
              </div>
              <input
                type="text"
                className={styles.inputField}
                placeholder="请输入用户名"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={loading}
              />
            </div>
          </div>

          <div className={styles.inputGroup}>
            <div className={styles.labelWrapper}>
              <label className={styles.labelText}>密码</label>
            </div>
            <div className={styles.inputWrapper}>
              <div className={styles.inputIconWrapper}>
                <img src={passwordIcon} className={styles.inputIcon} alt="Password" />
              </div>
              <input
                type="password"
                className={styles.inputField}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
              />
            </div>
          </div>

          <button type="submit" className={styles.submitButton} disabled={loading}>
            <span className={styles.buttonText}>{loading ? '登录中...' : '登录系统'}</span>
            {!loading && <img src={arrowIcon} className={styles.buttonIcon} alt="Arrow" />}
          </button>
        </form>
      </div>

      <div className={styles.blob3} />
    </div>
  );
};

export default Login;
