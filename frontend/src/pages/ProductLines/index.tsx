import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios, { AxiosError } from 'axios';
import styles from './index.module.scss';
import Sidebar from '../../components/Sidebar';

// Main content icons
import iconAdd from '../../assets/productLines/mmudts5q-40h3yf8.svg';
import iconSearch from '../../assets/productLines/mmudts5q-618nph3.svg';
import iconEdit from '../../assets/productLines/mmudts5q-xg9yqci.svg';
import iconDelete from '../../assets/productLines/mmudts5q-35upu3k.svg';
import iconUserSmall from '../../assets/productLines/mmudts5q-fcbgxyc.svg';
import iconDesc from '../../assets/productLines/mmudts5q-57ig9it.svg';

// Modal icons
import iconClose from '../../assets/productLines/icon-close.svg';

interface ProductLine {
  id: string;
  name: string;
  owners: string[];
  description?: string;
}

interface User {
  username: string;
  role: string;
}

const ProductLines: React.FC = () => {
  const navigate = useNavigate();
  const [productLines, setProductLines] = useState<ProductLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [currentProductLineId, setCurrentProductLineId] = useState<string | null>(null);
  
  const [newProductLine, setNewProductLine] = useState({
    name: '',
    owners: '',
    description: ''
  });
  
  // Delete Modal state
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [productLineToDelete, setProductLineToDelete] = useState<ProductLine | null>(null);

  const [submitLoading, setSubmitLoading] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    const userStr = localStorage.getItem('user');
    if (userStr) {
      setCurrentUser(JSON.parse(userStr));
    }
  }, []);

  useEffect(() => {
    const delayDebounceFn = setTimeout(() => {
      fetchProductLines();
    }, 300); // 300ms debounce

    return () => clearTimeout(delayDebounceFn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const fetchProductLines = async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      if (!token) {
        navigate('/login');
        return;
      }

      const response = await axios.get('/api/product-lines', {
        headers: { Authorization: `Bearer ${token}` },
        params: { q: searchQuery }
      });

      if (response.data.success) {
        setProductLines(response.data.data);
      } else {
        setError('获取产品线失败');
      }
    } catch (err) {
      console.error('Error fetching product lines:', err);
      const status = (err as AxiosError)?.response?.status;
      if (status === 401) {
        navigate('/login');
      } else {
        setError('加载数据出错');
      }
    } finally {
      setLoading(false);
    }
  };

  const openCreateModal = () => {
    setModalMode('create');
    setNewProductLine({ name: '', owners: '', description: '' });
    setIsModalOpen(true);
    setSubmitError('');
  };

  const openEditModal = (pl: ProductLine) => {
    setModalMode('edit');
    setCurrentProductLineId(pl.id);
    setNewProductLine({
      name: pl.name,
      owners: pl.owners.join(', '),
      description: pl.description || ''
    });
    setIsModalOpen(true);
    setSubmitError('');
  };

  const openDeleteModal = (pl: ProductLine) => {
    setProductLineToDelete(pl);
    setIsDeleteModalOpen(true);
    setSubmitError('');
  };

  const handleSubmitProductLine = async () => {
    if (!newProductLine.name || !newProductLine.owners) {
        setSubmitError('请填写必要信息');
        return;
    }

    setSubmitLoading(true);
    setSubmitError('');

    try {
        const token = localStorage.getItem('token');
        const ownersList = newProductLine.owners.split(/[,，]/).map(s => s.trim()).filter(Boolean);
        
        let response;
        if (modalMode === 'create') {
            response = await axios.post('/api/product-lines', {
                name: newProductLine.name,
                owners: ownersList,
                description: newProductLine.description
            }, {
                headers: { Authorization: `Bearer ${token}` }
            });
        } else {
            if (!currentProductLineId) return;
            response = await axios.put(`/api/product-lines/${currentProductLineId}`, {
                name: newProductLine.name,
                owners: ownersList,
                description: newProductLine.description
            }, {
                headers: { Authorization: `Bearer ${token}` }
            });
        }

        if (response.data.success) {
            setIsModalOpen(false);
            setNewProductLine({ name: '', owners: '', description: '' });
            fetchProductLines();
        } else {
            setSubmitError(response.data.message || (modalMode === 'create' ? '创建失败' : '更新失败'));
        }
    } catch (err) {
        console.error('Submit error:', err);
        const errorMessage = (err as AxiosError<{ message: string }>)?.response?.data?.message || (modalMode === 'create' ? '创建失败，请稍后重试' : '更新失败，请稍后重试');
        setSubmitError(errorMessage);
    } finally {
        setSubmitLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!productLineToDelete) return;
    
    setSubmitLoading(true);
    try {
      const token = localStorage.getItem('token');
      const response = await axios.delete(`/api/product-lines/${productLineToDelete.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      
      if (response.data.success) {
        setIsDeleteModalOpen(false);
        setProductLineToDelete(null);
        fetchProductLines();
      } else {
        alert(response.data.message || '删除失败');
      }
    } catch (err) {
      console.error('Delete error:', err);
      alert('删除失败，请稍后重试');
    } finally {
      setSubmitLoading(false);
    }
  };

  return (
    <div className={styles.frame}>
      <div className={styles.layout4}>
        <Sidebar />
        
        {currentUser?.role === 'admin' ? (
          <div className={styles.productLines6}>
            <div className={styles.container8}>
              <div className={styles.container7}>
                <div className={styles.heading12}>
                  <p className={styles.text6}>产品线管理</p>
                </div>
                <div className={styles.paragraph}>
                  <p className={styles.text7}>管理公司的产品线分类及负责人信息</p>
                </div>
              </div>
              <div className={styles.button2} style={{ cursor: 'pointer' }} onClick={openCreateModal}>
                <img src={iconAdd} className={styles.icon5} alt="Add" />
                <p className={styles.text8}>新增产品线</p>
              </div>
            </div>
            
            <div className={styles.productLines}>
              <div className={styles.textInput}>
                <input 
                  type="text" 
                  className={styles.text9} 
                  style={{border: 'none', background: 'transparent', outline: 'none', width: '100%'}}
                  placeholder="搜索产品线或负责人..." 
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <img src={iconSearch} className={styles.icon6} alt="Search" />
              </div>
            </div>

            <div className={styles.gridContainer}>
              {loading ? (
                <div>加载中...</div>
              ) : error ? (
                <div>{error}</div>
              ) : (
                productLines.map((pl) => (
                  <div key={pl.id} className={styles.productLineCard}>
                    <div className={styles.productLines2}>
                      <div className={styles.container10}>
                        <div className={styles.heading3}>
                          <p className={styles.text10}>{pl.name}</p>
                        </div>
                        <div className={styles.container9}>
                          <div className={styles.button3} style={{ cursor: 'pointer' }} onClick={() => openEditModal(pl)}>
                            <img src={iconEdit} className={styles.icon4} alt="Edit" />
                          </div>
                          <div className={styles.button4} style={{ cursor: 'pointer' }} onClick={() => openDeleteModal(pl)}>
                            <img src={iconDelete} className={styles.icon4} alt="Delete" />
                          </div>
                        </div>
                      </div>
                      <div className={styles.container14}>
                        <div className={styles.container12}>
                          <img src={iconUserSmall} className={styles.icon5} alt="User" />
                          <div className={styles.container11}>
                            {pl.owners.map((owner, idx) => (
                              <div key={idx} className={styles.text12} style={{ marginRight: 4 }}>
                                <p className={styles.text11}>{owner}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className={styles.container13}>
                          <img src={iconDesc} className={styles.icon7} alt="Desc" />
                          <div className={styles.paragraph2}>
                            <p className={styles.text13}>{pl.description || '暂无描述'}</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className={styles.productLines6} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
            <h2 style={{ color: '#1A1A1A', fontSize: '24px', marginBottom: '16px' }}>欢迎使用产品知识库管理平台</h2>
            <p style={{ color: '#666666', fontSize: '14px' }}>请从左侧菜单选择需要使用的功能</p>
          </div>
        )}
      </div>

      {isModalOpen && currentUser?.role === 'admin' && (
        <div className={styles.modalOverlay}>
            <div className={styles.container25}>
                <div className={styles.modal}>
                    <div className={styles.heading2}>
                        <p className={styles.text14}>{modalMode === 'create' ? '新增产品线' : '编辑产品线'}</p>
                    </div>
                    <div className={styles.button6} onClick={() => setIsModalOpen(false)} style={{cursor: 'pointer'}}>
                        <img src={iconClose} className={styles.icon8} alt="Close" />
                    </div>
                </div>
                <div className={styles.productLineForm}>
                    <div className={styles.container21}>
                        <div className={styles.label}>
                            <p className={styles.text17}>
                                <span className={styles.text15}>产品线名称&nbsp;</span>
                                <span className={styles.text16}>*</span>
                            </p>
                        </div>
                        <input 
                            className={styles.textInput2} 
                            placeholder="例如：电商交易核心"
                            value={newProductLine.name}
                            onChange={(e) => setNewProductLine({...newProductLine, name: e.target.value})}
                        />
                    </div>
                    <div className={styles.container22}>
                        <div className={styles.label2}>
                            <p className={styles.text17}>
                                <span className={styles.text15}>负责人&nbsp;</span>
                                <span className={styles.text16}>*</span>
                            </p>
                        </div>
                        <input 
                            className={styles.textInput2} 
                            placeholder="多个负责人请用逗号分隔"
                            value={newProductLine.owners}
                            onChange={(e) => setNewProductLine({...newProductLine, owners: e.target.value})}
                        />
                    </div>
                    <div className={styles.container23}>
                        <div className={styles.label3}>
                            <p className={styles.text20}>
                                <span className={styles.text15}>业务介绍&nbsp;</span>
                                <span className={styles.text19}>{newProductLine.description.length}/2000</span>
                            </p>
                        </div>
                        <textarea 
                            className={styles.textArea} 
                            placeholder="请输入产品线业务介绍..."
                            value={newProductLine.description}
                            onChange={(e) => setNewProductLine({...newProductLine, description: e.target.value})}
                        />
                    </div>
                    
                    {submitError && <div style={{color: 'red', padding: '0 24px'}}>{submitError}</div>}

                    <div className={styles.container24}>
                        <div className={styles.button7} onClick={() => setIsModalOpen(false)} style={{cursor: 'pointer'}}>
                            <p className={styles.text22}>取消</p>
                        </div>
                        <div className={styles.button8} onClick={handleSubmitProductLine} style={{cursor: 'pointer', opacity: submitLoading ? 0.7 : 1}}>
                            <p className={styles.text8}>{submitLoading ? '保存中...' : '确认保存'}</p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
      )}

      {isDeleteModalOpen && currentUser?.role === 'admin' && (
        <div className={styles.modalOverlay}>
            <div className={styles.deleteModalContainer}>
                <div className={styles.modal}>
                    <div className={styles.heading2}>
                        <p className={styles.text}>删除产品线</p>
                    </div>
                    <div className={styles.button} onClick={() => setIsDeleteModalOpen(false)}>
                        <img src={iconClose} className={styles.icon} alt="Close" />
                    </div>
                </div>
                <p className={styles.text5}>
                    <span className={styles.text2}>确定删除产品线</span>
                    <span className={styles.text3}>&nbsp;</span>
                    <span className={styles.text4}>{productLineToDelete?.name}</span>
                    <span className={styles.text2}>
                        &nbsp;吗？ 删除后无法恢复，且关联数据将不可见。
                    </span>
                </p>
                <div className={styles.autoWrapper}>
                    <div className={styles.button2} onClick={() => setIsDeleteModalOpen(false)}>
                        <p className={styles.text6}>取消</p>
                    </div>
                    <div className={styles.button3} onClick={handleConfirmDelete} style={{opacity: submitLoading ? 0.7 : 1}}>
                        <p className={styles.text7}>{submitLoading ? '删除中...' : '确认'}</p>
                    </div>
                </div>
            </div>
        </div>
      )}
    </div>
  );
};

export default ProductLines;
