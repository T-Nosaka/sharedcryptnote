import path from 'path';
import { decryptChi, validatePassword } from '@/app/lib/clientcrypto';
import { encryptExtensions } from '@/app/utils/constants';
import { deleteFileRaw, fetchRawFile, putRawFile } from './rawfile';

/*
 * ファイル復号化。暗号文を受け取り、ブラウザ側で復号して
 * .txt として保存し、元の .chi を削除する（E2EE）。
 */
export function useHandleFileDecrypt(
    setMessage: (str: string) => void,
    setLoading: (status: boolean) => void,
    callback?: (contents:string) => void ) {
  return async (
    gitinfostr: string,
    currentpath: string,
    filename: string,
    password: string,
  ) => {
    try {
        setLoading(true);
        const pwError = validatePassword(password);
        if (pwError) {
            setMessage(`Error: ${pwError}`);
            return;
        }
        const fileExtension = path.extname(filename);
        if (!encryptExtensions.includes(fileExtension.toLowerCase())) {
            setMessage('Error: Failed from decrypted file');
            return;
        }
        const selectFilePath = path.join(currentpath, filename);
        const ciphertext = await fetchRawFile(gitinfostr, selectFilePath, fileExtension);
        const result = await decryptChi(password, ciphertext);
        if (!result) {
            setMessage('Error: Failed to decrypt file. Please check your password.');
            return;
        }
        const newFilePath = selectFilePath.slice(0, -fileExtension.length) + '.txt';
        await putRawFile(gitinfostr, newFilePath, '.txt', result.plaintext);
        await deleteFileRaw(gitinfostr, selectFilePath);
        if (callback)
            callback('');
    } catch (error) {
        setMessage(`Error: ${error instanceof Error ? error.message : 'An unexpected error occurred.'}`);
        console.error(error);
    } finally {
        setLoading(false);
    }
  };
}
