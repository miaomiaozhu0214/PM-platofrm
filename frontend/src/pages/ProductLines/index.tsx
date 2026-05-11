import React from 'react'
import styles from './index.module.scss'
import ProductLinesPanel from './ProductLinesPanel'

const ProductLines: React.FC = () => (
  <div className={styles.frame}>
    <ProductLinesPanel />
  </div>
)

export default ProductLines
