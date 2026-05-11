import React, { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import styles from './index.module.scss';

// Import assets (using ProductLines assets as base)
import iconFigma from '../../assets/productLines/mmudts5q-flsyb95.svg';
import iconDashboard from '../../assets/productLines/mmudts5q-vinnv4l.svg';
import iconFeatures from '../../assets/productLines/mmudts5q-bva24pl.svg';
import iconIteration from '../../assets/productLines/mmudts5q-mvibyyu.svg';
import iconConflict from '../../assets/productLines/mmudts5q-3j9qndu.svg';
import iconUser from '../../assets/productLines/mmudts5q-7rs9ouw.svg';
import iconLogout from '../../assets/productLines/mmudts5q-407zqoj.svg';
import iconSettings from '../../assets/productLines/mmudts5q-7rs9ouw.svg';

interface User {
  username: string;
  role: string;
}

const Sidebar: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [currentUser] = useState<User | null>(() => {
    const userStr = localStorage.getItem('user');
    return userStr ? JSON.parse(userStr) : null;
  });

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    navigate('/login');
  };

  const isActive = (path: string) => {
    if (path === '/dashboard' && location.pathname === '/dashboard') return true;
    if (path !== '/dashboard' && location.pathname.startsWith(path)) return true;
    return false;
  };

  const menuItems = [
    {
      path: '/dashboard',
      label: '仪表盘',
      icon: iconDashboard,
      roles: ['admin', 'pm'] // visible to all
    },
    {
      path: '/features',
      label: '全量功能库',
      icon: iconFeatures,
      roles: ['admin', 'pm']
    },
    {
      path: '/iterations',
      label: '历史文档处理',
      icon: iconIteration,
      roles: ['admin', 'pm']
    },
    {
      path: '/conflicts', // Placeholder path
      label: '冲突检测',
      icon: iconConflict,
      roles: ['admin', 'pm']
    },
    {
      path: '/users',
      label: '用户管理',
      icon: iconUser,
      roles: ['admin']
    },
    {
      path: '/platform-settings',
      label: '基础配置',
      icon: iconSettings,
      roles: ['admin']
    },
    {
      path: '/llm-prompt-debug',
      label: 'LLM 提示词日志',
      icon: iconSettings,
      roles: ['admin']
    },
    {
      path: '/cursor-sdk-debug',
      label: 'Cursor SDK 调试',
      icon: iconSettings,
      roles: ['admin']
    }
  ];

  return (
    <div className={styles.sidebar}>
      <div className={styles.header}>
        <div className={styles.logoContainer}>
          <img src={iconFigma} className={styles.logoIcon} alt="Logo" />
        </div>
        <div className={styles.title}>
          <p>产品知识库管理平台</p>
        </div>
      </div>

      <div className={styles.menu}>
        {menuItems.map((item) => {
          // Check role permission
          const userRole = currentUser?.role || 'pm';
          if (!item.roles.includes(userRole)) {
            return null;
          }

          const active = isActive(item.path);

          return (
            <div 
              key={item.path}
              className={`${styles.menuItem} ${active ? styles.active : ''}`}
              onClick={() => navigate(item.path)}
            >
              {active && <div className={styles.activeBar} />}
              <img src={item.icon} className={styles.menuIcon} alt={item.label} />
              <p className={styles.menuText}>{item.label}</p>
            </div>
          );
        })}
      </div>

      <div className={styles.footer}>
        <div className={styles.userCard}>
          <div className={styles.userInfo}>
            <div className={styles.avatar}>
              <p>{currentUser?.username?.[0]?.toUpperCase() || 'A'}</p>
            </div>
            <div className={styles.details}>
              <div className={styles.username}>
                <p>{currentUser?.username || 'admin'}</p>
              </div>
              <div className={styles.role}>
                <p>{currentUser?.role === 'admin' ? '系统管理员' : '产品经理'}</p>
              </div>
            </div>
          </div>
          <div className={styles.logoutBtn} onClick={handleLogout}>
            <img src={iconLogout} alt="Logout" />
          </div>
        </div>
      </div>
    </div>
  );
};

export default Sidebar;
