import path from 'path';
import { encryptChi, validatePassword } from '@/app/lib/clientcrypto';
import { textExtensions } from '@/app/utils/constants';
import { deleteFileRaw, fetchRawFile, putRawFile } from './rawfile';

/*
 * ファイル暗号化。平文バイト列を受け取り、ブラウザ側で暗号化して
 * .chi として保存し、元のファイルを削除する（E2EE）。
 */
export function useHandleFileEncrypt(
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
        if (!textExtensions.includes(fileExtension.toLowerCase())) {
            setMessage('Error: Failed from encrypted file');
            return;
        }
        const selectFilePath = path.join(currentpath, filename);
        const plainBytes = await fetchRawFile(gitinfostr, selectFilePath, fileExtension);
        const ciphertext = await encryptChi(password, plainBytes);
        const newFilePath = selectFilePath.slice(0, -fileExtension.length) + '.chi';
        await putRawFile(gitinfostr, newFilePath, '.chi', ciphertext);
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
