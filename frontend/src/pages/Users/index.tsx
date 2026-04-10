import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { useNavigate } from 'react-router-dom';
import styles from './index.module.scss';
import Sidebar from '../../components/Sidebar';

// Import assets
import iconAddUser from '../../assets/users/mmvohiit-75as8n8.svg';
import iconAvatarAlibaba from '../../assets/users/mmvohiit-oxct9r8.svg';
import iconAvatarUser from '../../assets/users/mmvohiit-6s6z2ry.svg';
import iconEditActive from '../../assets/users/mmvohiit-nqb2ok2.svg';
import iconEditDisabled from '../../assets/users/mmvohiit-ldo6r46.svg';
import iconDisable from '../../assets/users/mmvohiit-3tilage.svg';
import iconEnable from '../../assets/users/mmvohiit-z9sw82z.svg';
import iconClose from '../../assets/productLines/icon-close.svg';
import iconModalAddUser from '../../assets/users/iconModalAddUser.svg';
import iconModalEditUser from '../../assets/users/iconModalEditUser.svg';

interface User {
  id: string;
  name: string;
  role: string;
  productLines: string;
  productLineIds?: string[];
  status: 'active' | 'disabled';
  createdTime: string;
  avatar: string;
  isSystemAdmin?: boolean;
}

interface ProductLine {
  id: string;
  name: string;
}

interface UserPayload {
  role: string;
  productLineIds: string[];
  username?: string;
  password?: string;
}

const Users: React.FC = () => {
  const navigate = useNavigate();
  const [users, setUsers] = useState<User[]>([]);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [allProductLines, setAllProductLines] = useState<ProductLine[]>([]);
  
  // Modal State
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [userToEdit, setUserToEdit] = useState<User | null>(null);
  const [submitLoading, setSubmitLoading] = useState(false);

  // Form State
  const [formData, setFormData] = useState({
    name: '',
    password: '',
    role: 'pm', // 'admin' | 'pm'
    productLineIds: [] as string[]
  });
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    const userStr = localStorage.getItem('user');
    if (userStr) {
      setCurrentUser(JSON.parse(userStr));
    }
    fetchData();
  }, []);

  // Effect to handle role changes for Product Lines
  useEffect(() => {
    if (formData.role === 'admin') {
      // If Admin, select all product lines
      setFormData(prev => ({
        ...prev,
        productLineIds: allProductLines.map(pl => pl.id)
      }));
    }
  }, [formData.role, allProductLines]);

  const fetchData = async () => {
    try {
      const token = localStorage.getItem('token');
      
      const [usersRes, plRes] = await Promise.all([
        axios.get('/api/users', { headers: { Authorization: `Bearer ${token}` } }),
        axios.get('/api/product-lines', { headers: { Authorization: `Bearer ${token}` } })
      ]);

      let productLinesMap = new Map();
      if (plRes.data.success) {
        setAllProductLines(plRes.data.data);
        productLinesMap = new Map(plRes.data.data.map((pl: ProductLine) => [pl.id, pl.name]));
      }

      if (usersRes.data.success) {
        const mappedUsers: User[] = usersRes.data.data.items.map((u: {
          id: string;
          username: string;
          role: string;
          productLineIds: string[];
          status: 'active' | 'disabled';
          createdAt: string;
        }) => {
          const roleName = u.role === 'admin' ? '系统管理员' : '产品经理';
          
          let plText = '';
          if (u.role === 'admin') {
            plText = '所有产品线';
          } else {
            const plNames = u.productLineIds?.map((id: string) => productLinesMap.get(id)).filter(Boolean);
            plText = plNames?.length ? plNames.join('、') : '无关联产品线';
          }

          const date = new Date(u.createdAt);
          const formattedDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

          return {
            id: u.id,
            name: u.username,
            role: roleName,
            productLines: plText,
            productLineIds: u.productLineIds || [],
            status: u.status,
            createdTime: formattedDate,
            avatar: u.role === 'admin' ? iconAvatarAlibaba : iconAvatarUser,
            isSystemAdmin: u.role === 'admin'
          };
        });
        setUsers(mappedUsers.sort((a, b) => {
          // Get current user ID from localStorage to ensure we have it for sorting
          const userStr = localStorage.getItem('user');
          const currentUserId = userStr ? JSON.parse(userStr).id : '';

          // Current logged-in user comes first
          if (a.id === currentUserId) return -1;
          if (b.id === currentUserId) return 1;

          // Sort by creation time for others (newest first)
          return new Date(b.createdTime).getTime() - new Date(a.createdTime).getTime();
        }));
      }
    } catch (err) {
      console.error('Failed to fetch data', err);
    }
  };

  const toggleUserStatus = async (id: string) => {
    const user = users.find(u => u.id === id);
    if (!user) return;

    const newStatus = user.status === 'active' ? 'disabled' : 'active';
    
    try {
      const token = localStorage.getItem('token');
      await axios.put(`/api/users/${id}/status`, 
        { status: newStatus },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      
      setUsers(users.map(u => {
        if (u.id === id) {
          return { ...u, status: newStatus };
        }
        return u;
      }));
    } catch (err) {
      console.error('Failed to update user status', err);
      alert('更新状态失败');
    }
  };

  const openAddModal = () => {
    setFormData({
      name: '',
      password: '',
      role: 'pm',
      productLineIds: []
    });
    setShowPassword(false);
    setIsAddModalOpen(true);
  };

  const openEditModal = (user: User) => {
    setUserToEdit(user);
    setFormData({
      name: user.name,
      password: '', // Don't show existing password
      role: user.role === '系统管理员' ? 'admin' : 'pm',
      productLineIds: user.productLineIds || []
    });
    setShowPassword(false);
    setIsEditModalOpen(true);
  };

  const handleProductLineToggle = (id: string) => {
    if (formData.role === 'admin') return; // Cannot modify if admin
    const currentIds = formData.productLineIds;
    if (currentIds.includes(id)) {
      setFormData({ ...formData, productLineIds: currentIds.filter(pid => pid !== id) });
    } else {
      setFormData({ ...formData, productLineIds: [...currentIds, id] });
    }
  };

  const handleSelectAllProductLines = () => {
    if (formData.role === 'admin') return; // Cannot modify if admin
    if (formData.productLineIds.length === allProductLines.length) {
      setFormData({ ...formData, productLineIds: [] });
    } else {
      setFormData({ ...formData, productLineIds: allProductLines.map(pl => pl.id) });
    }
  };

  const handleSave = async () => {
    if (!formData.name) {
      alert('请输入姓名');
      return;
    }
    // For Add, password is required. For Edit, it's optional (only if changing).
    if (isAddModalOpen && !formData.password) {
      alert('请输入初始密码');
      return;
    }

    setSubmitLoading(true);
    try {
      const token = localStorage.getItem('token');
      const payload: UserPayload = {
        role: formData.role,
        productLineIds: formData.productLineIds
      };
      
      if (isAddModalOpen) {
        payload.username = formData.name;
        payload.password = formData.password;
        await axios.post('/api/users', payload, {
          headers: { Authorization: `Bearer ${token}` }
        });
      } else if (userToEdit) {
        if (formData.password) {
            payload.password = formData.password;
        }
        await axios.put(`/api/users/${userToEdit.id}`, payload, {
          headers: { Authorization: `Bearer ${token}` }
        });

        // Check logout condition
        if (currentUser && userToEdit.id === currentUser.id && formData.role !== (currentUser.isSystemAdmin ? 'admin' : 'pm')) {
             localStorage.removeItem('token');
             localStorage.removeItem('user');
             navigate('/login');
             return;
        }
      }

      setIsAddModalOpen(false);
      setIsEditModalOpen(false);
      fetchData();
    } catch (err: unknown) {
      console.error('Save error:', err);
      if (axios.isAxiosError(err)) {
        alert(err.response?.data?.message || '保存失败');
      } else {
        alert('保存失败');
      }
    } finally {
      setSubmitLoading(false);
    }
  };

  const renderModalContent = (isAdd: boolean) => {
    return (
        <div className={styles.container23}>
            <div className={styles.userFormModal}>
              <div className={styles.heading2}>
                <img src={isAdd ? iconModalAddUser : iconModalEditUser} className={styles.icon6} alt="Icon" />
                <p className={styles.text25}>{isAdd ? '新增用户' : '编辑用户'}</p>
              </div>
              <div className={styles.button5} onClick={() => { setIsAddModalOpen(false); setIsEditModalOpen(false); }}>
                <img src={iconClose} className={styles.icon7} alt="Close" />
              </div>
            </div>
            <div className={styles.form}>
              <div className={styles.container17}>
                <div className={styles.container15}>
                  <div className={styles.label}>
                    <p className={styles.text28}>
                      <span className={styles.text26}>姓名&nbsp;</span>
                      <span className={styles.text27}>*</span>
                    </p>
                  </div>
                  <div className={styles.textInput}>
                    {isAdd ? (
                        <input 
                            placeholder="请输入姓名" 
                            value={formData.name}
                            onChange={(e) => setFormData({...formData, name: e.target.value})}
                        />
                    ) : (
                        <p className={styles.text26}>{formData.name}</p>
                    )}
                  </div>
                </div>
                <div className={styles.container16}>
                  <div className={styles.label}>
                    <p className={styles.text28}>
                      <span className={styles.text26}>密码&nbsp;</span>
                      <span className={styles.text27}>*</span>
                    </p>
                  </div>
                  <div className={styles.textInput2}>
                    <input 
                        type={showPassword ? "text" : "password"}
                        placeholder={isAdd ? "请输入初始密码" : "如需修改请输入新密码"}
                        value={formData.password}
                        onChange={(e) => setFormData({...formData, password: e.target.value})}
                    />
                    <div 
                        className={styles.icon8} 
                        onClick={() => setShowPassword(!showPassword)}
                        style={{ fontSize: '12px', color: '#94a3b8', display: 'flex', alignItems: 'center' }}
                    >
                        {showPassword ? 'Hide' : 'Show'}
                    </div>
                  </div>
                </div>
              </div>
              <div className={styles.container19}>
                <div className={styles.label2}>
                  <p className={styles.text26}>账号角色</p>
                </div>
                <div className={styles.container18}>
                  <div 
                    className={`${styles.roleOption} ${formData.role === 'pm' ? styles.selected : styles.unselected}`}
                    onClick={() => setFormData({...formData, role: 'pm'})}
                  >
                    产品经理
                  </div>
                  <div 
                    className={`${styles.roleOption} ${formData.role === 'admin' ? styles.selected : styles.unselected}`}
                    onClick={() => setFormData({...formData, role: 'admin'})}
                  >
                    系统管理员
                  </div>
                </div>
              </div>
              <div className={styles.container22}>
                <div className={styles.container20}>
                  <div className={styles.label3}>
                    <p className={styles.text26}>所属产品线 (多选)</p>
                  </div>
                  <div 
                    className={styles.button6} 
                    onClick={handleSelectAllProductLines}
                    style={{ 
                        opacity: formData.role === 'admin' ? 0.5 : 1,
                        cursor: formData.role === 'admin' ? 'not-allowed' : 'pointer'
                    }}
                  >
                    <p className={styles.text33}>全选</p>
                  </div>
                </div>
                <div 
                    className={styles.container21}
                    style={{ 
                        opacity: formData.role === 'admin' ? 0.5 : 1,
                        background: formData.role === 'admin' ? '#f1f5f9' : '#f8fafc'
                    }}
                >
                  {allProductLines.map(pl => (
                      <div 
                        key={pl.id} 
                        className={`${styles.productLineItem} ${formData.productLineIds.includes(pl.id) ? styles.selected : ''}`}
                        onClick={() => handleProductLineToggle(pl.id)}
                        style={{ cursor: formData.role === 'admin' ? 'not-allowed' : 'pointer' }}
                      >
                        <div className={`${styles.checkbox} ${formData.productLineIds.includes(pl.id) ? styles.checked : ''}`}>
                            {formData.productLineIds.includes(pl.id) && (
                                <svg width="10" height="8" viewBox="0 0 10 8" fill="none" xmlns="http://www.w3.org/2000/svg">
                                    <path d="M1 4L3.5 6.5L9 1" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                                </svg>
                            )}
                        </div>
                        <p>{pl.name}</p>
                      </div>
                  ))}
                  {allProductLines.length === 0 && (
                      <div className={styles.productLineItem}>
                          <p style={{ color: '#94a3b8' }}>暂无产品线</p>
                      </div>
                  )}
                </div>
              </div>
            </div>
            <div className={styles.userFormModal2}>
              <div className={styles.button7} onClick={() => { setIsAddModalOpen(false); setIsEditModalOpen(false); }}>
                <p className={styles.text37}>取消</p>
              </div>
              <div className={styles.button8} onClick={handleSave}>
                <p className={styles.text8}>{submitLoading ? '保存中...' : '保存'}</p>
              </div>
            </div>
        </div>
    );
  };

  return (
    <div className={styles.frame}>
      <div className={styles.layout4}>
        <Sidebar />
        <div className={styles.users8}>
          <div className={styles.container8}>
            <div className={styles.container7}>
              <div className={styles.heading12}>
                <p className={styles.text6}>用户管理</p>
              </div>
              <div className={styles.paragraph}>
                <p className={styles.text7}>
                  管理系统登录用户账号、角色权限与所属产品线。
                </p>
              </div>
            </div>
            <div className={styles.button2} onClick={openAddModal} style={{ cursor: 'pointer' }}>
              <img src={iconAddUser} className={styles.icon5} alt="Add User" />
              <p className={styles.text8}>新增用户</p>
            </div>
          </div>
          <div className={styles.table}>
            <div className={styles.tableRow}>
              <div className={styles.autoWrapper}>
                <p className={styles.text9}>姓名</p>
                <p className={styles.text10}>角色</p>
              </div>
              <p className={styles.text11}>所属产品线</p>
              <div className={styles.autoWrapper2}>
                <p className={styles.text12}>状态</p>
                <p className={styles.text13}>创建时间</p>
              </div>
              <p className={styles.text14}>操作</p>
            </div>
            <div className={styles.tableBody}>
              {users.map((user) => {
                const isSelf = currentUser && user.id === currentUser.id;
                
                return (
                <div key={user.id} className={user.status === 'active' ? styles.tableRow2 : styles.tableRow3}>
                  {user.status === 'active' ? (
                    // Active Row Structure
                    <>
                      <div className={styles.autoWrapper3}>
                        <div className={styles.container10}>
                          <div className={styles.container9}>
                            <img
                              src={user.avatar}
                              className={styles.icon4}
                              alt="Avatar"
                            />
                          </div>
                          <div className={styles.text15}>
                            <p className={styles.alibaba}>{user.name}</p>
                          </div>
                          {isSelf && (
                            <div className={styles.text17}>
                              <p className={styles.text16}>当前</p>
                            </div>
                          )}
                        </div>
                        <div className={styles.users}>
                          <div className={user.role === '系统管理员' ? styles.text19 : styles.text19_pm}>
                            <p className={styles.text18}>{user.role}</p>
                          </div>
                        </div>
                      </div>
                      <p className={styles.text20}>{user.productLines}</p>
                      <div className={styles.autoWrapper4}>
                        <div className={styles.users2}>
                          <div className={styles.text22}>
                            <p className={styles.text21}>启用中</p>
                          </div>
                        </div>
                        <p className={styles.a202603071558}>{user.createdTime}</p>
                      </div>
                      <div className={styles.container11}>
                        <div className={styles.button3} onClick={() => openEditModal(user)} style={{ cursor: 'pointer' }}>
                          <img
                            src={iconEditActive}
                            className={styles.icon4}
                            alt="Edit"
                          />
                        </div>
                        {!isSelf && (
                          <div 
                            className={styles.button4} 
                            onClick={() => toggleUserStatus(user.id)}
                            style={{ cursor: 'pointer', opacity: 1 }}
                          >
                            <img
                              src={iconDisable}
                              className={styles.icon4}
                              alt="Disable"
                            />
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    // Disabled Row Structure
                    <>
                      <div className={styles.autoWrapper5}>
                        <div className={styles.users3}>
                          <div className={styles.container13}>
                            <div className={styles.container12}>
                              <img
                                src={user.avatar}
                                className={styles.icon4}
                                alt="Avatar"
                              />
                            </div>
                            <div className={styles.text23}>
                              <p className={styles.alibaba}>{user.name}</p>
                            </div>
                          </div>
                        </div>
                        <div className={styles.users4}>
                          <div className={styles.text25}>
                            <p className={styles.text24}>{user.role}</p>
                          </div>
                        </div>
                      </div>
                      <div className={styles.users5}>
                        <p className={styles.text26}>{user.productLines}</p>
                      </div>
                      <div className={styles.autoWrapper6}>
                        <div className={styles.users6}>
                          <div className={styles.text28}>
                            <p className={styles.text27}>已禁用</p>
                          </div>
                        </div>
                        <div className={styles.users7}>
                          <p className={styles.a202603121558}>{user.createdTime}</p>
                        </div>
                      </div>
                      <div className={styles.container14}>
                        <div className={styles.button3} onClick={() => openEditModal(user)} style={{ cursor: 'pointer' }}>
                          <img
                            src={iconEditDisabled}
                            className={styles.icon4}
                            alt="Edit"
                          />
                        </div>
                        {!isSelf && (
                          <div 
                            className={styles.button3}
                            onClick={() => toggleUserStatus(user.id)}
                            style={{ cursor: 'pointer' }}
                          >
                            <img
                              src={iconEnable}
                              className={styles.icon4}
                              alt="Enable"
                            />
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )})}
            </div>
          </div>
        </div>
      </div>

      {isAddModalOpen && (
        <div className={styles.container24}>
            {renderModalContent(true)}
        </div>
      )}

      {isEditModalOpen && (
        <div className={styles.container24}>
            {renderModalContent(false)}
        </div>
      )}
    </div>
  );
}

export default Users;
