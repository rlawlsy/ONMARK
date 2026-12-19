import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Admin } from './Admin';
import { Student } from './Student';
import { usePath } from './router';
import { Header } from './ui';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './styles.css';

function App() {
  const path = usePath();
  // 토큰은 메모리에만 둔다. 학생 화면을 다녀와도 남지만, 새로고침하거나 탭을 닫으면 사라져 공용 PC에 남지 않는다.
  const [token, setToken] = useState('');
  const admin = path.startsWith('/admin');
  return (
    <>
      <Header path={path} council={admin || !!token} />
      {admin ? <Admin path={path} token={token} onLogin={setToken} /> : <Student path={path} />}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
