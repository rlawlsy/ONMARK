import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Admin } from './Admin';
import { Student } from './Student';
import { usePath } from './router';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './styles.css';

const App = () => (usePath() === '/admin' ? <Admin /> : <Student />);

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
