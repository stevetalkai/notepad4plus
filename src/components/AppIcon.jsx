import icon from '../../src-tauri/icons/128x128@2x.png';

export function AppIcon({ size }) {
  return <img className="product-icon" src={icon} alt="" width={size} height={size} draggable={false} />;
}
