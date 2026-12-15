import { decryptChi, validatePassword } from '@/app/lib/clientcrypto';
import { encryptExtensions } from '@/app/utils/constants';
import { fetchRawFile } from './rawfile';

/*
 * ファイル取得。.chi は暗号文を受け取り、ブラウザ側で復号する（E2EE）。
 */
export async function handleFileGet(
    gitinfostr: string,
    fileEncoding: string,
    relativeFilePath : string,
    fileExtension : string,
    password: string,
    setMessage: (str: string) => void,
    setLoading: (status: boolean) => void,
    callback?: (contents:string, enc?: string | null) => void) {
    try {
        setLoading(true);
        if (encryptExtensions.includes(fileExtension.toLowerCase())) {
            const pwError = validatePassword(password);
            if (pwError) {
                setMessage(`Error: ${pwError}`);
                return;
            }
            const ciphertext = await fetchRawFile(gitinfostr, relativeFilePath, fileExtension);
            const result = await decryptChi(password, ciphertext);
            if (!result) {
                setMessage('Error: Failed to decrypt file');
                return;
            }
            const content = new TextDecoder(fileEncoding).decode(result.plaintext);
            if (callback)
                callback(content, result.enc);
            return;
        }
        const response = await fetch('/api/file-content/get', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ gitinfostr: gitinfostr, fileEncoding:fileEncoding, relativeFilePath: relativeFilePath, fileExtension: fileExtension }),
        });
        const data = await response.json();
        if (response.ok) {
            if (callback)
                callback(data.content, null);
        } else {
            setMessage(`Error: ${data.error}`);
        }
    } catch (error) {
        setMessage(`Error: ${error instanceof Error ? error.message : 'An unexpected error occurred.'}`);
        console.error(error);
    } finally {
        setLoading(false);
    }
}
