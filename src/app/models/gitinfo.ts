import { DefaultLogFields, DiffResult, ResetMode, simpleGit, SimpleGit, SimpleGitOptions } from 'simple-git';

import fs from 'fs/promises';
import { writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path, { join } from 'path';
import { randomBytes } from 'crypto';
import { unlink } from 'fs/promises';

/*
 * リポジトリ情報
 */
export interface Repo {
  name: string;
  encoding: string;
  sshkey?: string;
}

/*
 * ステータスインターフェース
 */
export interface StatusReulst {
    changedFiles: { path: string; index: string, working_dir: string }[];
    branch: string;
    ahead: number;
    behind: number;
}

/*
 * Git情報
 */
export class GitInfo {
    name:string;
    basepath:string;
    encoding: string = 'utf-8';

    sshkey?:string = undefined;

    /*
     * リポジトリ単位の直列化ロック
     * fetch/pull等が同時実行されるとFETCH_HEADが壊れるため、
     * 同一リポジトリへの変更系操作は順番に実行する
     */
    private static repoLocks = new Map<string, Promise<unknown>>();

    private static async withRepoLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
        const prev = GitInfo.repoLocks.get(key) ?? Promise.resolve();
        let release!: () => void;
        const current = new Promise<void>((resolve) => { release = resolve; });
        const chained = prev.then(() => current);
        GitInfo.repoLocks.set(key, chained);
        await prev.catch(() => undefined);
        try {
            return await fn();
        } finally {
            release();
            if (GitInfo.repoLocks.get(key) === chained) {
                GitInfo.repoLocks.delete(key);
            }
        }
    }

    // コンストラクタ
    constructor( name: string, path: string ) {
        this.name = name;
        this.basepath = path;
    }

    /*
     * JSON化
     */
    toJSON(): Repo {
        return {
            name: this.name,
            encoding: this.encoding,
            sshkey: this.sshkey,
        };
    }

    /*
     * SSH鍵ファイル作成
     */
    static async _makesshkeyfile( sshkey: string ) : Promise<string> {
        const tempDir = tmpdir();
        const unique = randomBytes(16).toString('hex');
        const sshkeyfile = join(tempDir, `tempfile_${unique}.key`);
        await writeFile(sshkeyfile, sshkey, 'utf-8');
        // パーミッションを600に変更
        await fs.chmod(sshkeyfile, 0o600);
        return sshkeyfile;
    }

    /*
     * SSH鍵ファイル削除
     */
    static async _deletesshkeyfile( sshkeyfile: string ) : Promise<void> {
        try {
            await unlink(sshkeyfile);
        } catch (error) {
            console.error('Error deleting SSH key file:', error);
        }
    }

    /*
     * Clone
     */
    static async clone( basepath: string, url: string, name:string, username:string, email:string, sshkey?: string ) : Promise<GitInfo | null> {

        // Gitリポジトリ作成
        try {
            await fs.access(basepath);
        } catch {
            await fs.mkdir(basepath, { recursive: true });
        }

        // SSH鍵ファイル作成
        let sshkeyfile = undefined;
        if (sshkey) {
            sshkeyfile = await GitInfo._makesshkeyfile(sshkey);
        }

        // simple-gitのオプション
        const options: Partial<SimpleGitOptions> = {
            baseDir: basepath,
            unsafe: { allowUnsafeSshCommand: true },
            binary: 'git',
            maxConcurrentProcesses: 6,
            timeout: {
                block: 20000,
            },
            config: ['pull.rebase', 'true']
        };
        if( sshkey != undefined ) {
            options.config = [
            `core.sshCommand=ssh -i ${sshkeyfile} -o StrictHostKeyChecking=no -F /dev/null`
            ];
        }

        try {
            const git: SimpleGit = simpleGit(options);

            // リポジトリのクローン
            await git.clone(url,name);

            // cloneしたインスタンス
            const newinstance = new GitInfo( name, basepath );
            if( sshkey != undefined ) {
                newinstance.sshkey = sshkey;
            }
            await newinstance.SetBasicConfig(email,username);

            return newinstance;
        } catch (error) {
            console.error('Error during git clone:', error);
            return null;
        } finally {
            // SSH鍵ファイルを削除
            if( sshkeyfile != undefined ) {
                GitInfo._deletesshkeyfile(sshkeyfile);
            }
        }
    }

    /*
     * ベースディレクトリ
     */
    baseDir(): string {
        return path.join(this.basepath, this.name);
    }

    /*
     * 基本設定
     */
    async SetBasicConfig(email:string,username:string) : Promise<void> {

        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);
            await git.addConfig('pull.rebase', 'true');
            await git.addConfig('core.quotepath', 'false', true, 'worktree');

            await git.addConfig('user.email', email, true, 'worktree');
            await git.addConfig('user.name', username, true, 'worktree');
            

        } catch (err) {
            console.error('エラー:', err);
        }
    }

    /*
     * 差分取得
     */
    async getChangedFiles() : Promise<StatusReulst> {

        const result : StatusReulst = { changedFiles : [], branch: '', ahead: 0, behind: 0 };

        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            // git status を実行し、リポジトリの状態を取得
            const status = await git.status();
            const brresult = await git.branch();

            // 差分のあるファイル（変更済み、追加済み、削除済み）のリストを取得
            const changedFiles = status.files
                .filter(file => file.working_dir !== ' ' || file.index !== ' ')
                .map(file => ({path:file.path,index:file.index,working_dir:file.working_dir}));

            result.changedFiles = changedFiles;
            result.ahead = status.ahead;
            result.behind = status.behind;
            result.branch = brresult.current;

            return result;
        } catch (err) {
            console.error('エラー:', err);
            return result;
        }
    }

    /*
     * Git Rebase continue
     */
    async RebaseContinue() : Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.rebaseContinueImpl());
    }

    private async rebaseContinueImpl() : Promise<void> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            // git rebase --continue を実行
            await git.rebase(['--continue']);
        } catch (error) {
            console.error('Error during git rebase continue:', error);
            throw error;
        }
    }               

    /*
     * Git Reset
     */
    async ResetHard(): Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.resetHardImpl());
    }

    private async resetHardImpl() : Promise<void> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            // git reset --hard を実行
            await git.reset(ResetMode.HARD);
        } catch (error) {
            console.error('Error during git reset:', error);
            throw error;
        }
    }

    /*
     * Git Reset
     */
    async FileReset( filepath: string ): Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.fileResetImpl(filepath));
    }

    private async fileResetImpl( filepath: string ) : Promise<void> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            await git.reset(['--', filepath]);
            const status = await git.status([filepath]);
            const changedFiles = status.files;
            if (changedFiles.length > 0)
                await git.checkout(['--', filepath]);
        } catch (error) {
            console.error('Error during git file reset:', error);
            throw error;
        }
    }

    /*
     * Git Commit
     */
    async Commit( commitmessage: string ): Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.commitImpl(commitmessage));
    }

    private async commitImpl( commitmessage: string ) : Promise<void> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            // git add . を実行
            await git.add('./*');

            // git commit -m "commitmessage" を実行
            await git.commit(commitmessage);
        } catch (error) {
            console.error('Error during git commit:', error);
            throw error;
        }
    }

    /*
     * Git Push
     */
    async Push(): Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.pushImpl());
    }

    private async pushImpl() : Promise<void> {
        let sshkeyfile = undefined;
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
                unsafe: { allowUnsafeSshCommand: true },
            };
            // SSH鍵ファイル作成
            if (this.sshkey != undefined) {
                sshkeyfile = await GitInfo._makesshkeyfile(this.sshkey);
            }
            if( sshkeyfile != undefined ) {
                options.config = [
                `core.sshCommand=ssh -i ${sshkeyfile} -o StrictHostKeyChecking=no -F /dev/null`
                ];
            }

            const git: SimpleGit = simpleGit(options);

            // git push を実行
            await git.push();
        } catch (error) {
            console.error('Error during git push:', error);
            throw error;
        } finally {
            // SSH鍵ファイルを削除
            if( sshkeyfile != undefined ) {
                GitInfo._deletesshkeyfile(sshkeyfile);
            }            
        }
    }

    /*
     * Git Pull
     */
    async Pull(): Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.pullImpl());
    }

    private async pullImpl() : Promise<void> {
        let sshkeyfile = undefined;
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
                unsafe: { allowUnsafeSshCommand: true },
            };
            // SSH鍵ファイル作成
            if (this.sshkey != undefined) {
                sshkeyfile = await GitInfo._makesshkeyfile(this.sshkey);
            }
            if( sshkeyfile != undefined ) {
                options.config = [
                `core.sshCommand=ssh -i ${sshkeyfile} -o StrictHostKeyChecking=no -F /dev/null`
                ];
            }

            const git: SimpleGit = simpleGit(options);

            // git pull を実行
            await git.pull();
        } catch (error) {
            console.error('Error during git pull:', error);
            throw error;
        } finally {
            // SSH鍵ファイルを削除
            if( sshkeyfile != undefined ) {
                GitInfo._deletesshkeyfile(sshkeyfile);
            }            
        }
    }

    /*
     * Git Fetch
     */
    async Fetch(): Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.fetchImpl());
    }

    private async fetchImpl() : Promise<void> {
        let sshkeyfile = undefined;
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
                unsafe: { allowUnsafeSshCommand: true },
            };
            // SSH鍵ファイル作成
            if (this.sshkey != undefined) {
                sshkeyfile = await GitInfo._makesshkeyfile(this.sshkey);
            }
            if( sshkeyfile != undefined ) {
                options.config = [
                `core.sshCommand=ssh -i ${sshkeyfile} -o StrictHostKeyChecking=no -F /dev/null`
                ];
            }

            const git: SimpleGit = simpleGit(options);

            // git fetch を実行
            await git.fetch();
        } catch (error) {
            console.error('Error during git fetch:', error);
            throw error;
        } finally {
            // SSH鍵ファイルを削除
            if( sshkeyfile != undefined ) {
                GitInfo._deletesshkeyfile(sshkeyfile);
            }            
        }
    }

    /*
     * Git Add
     */
    async Add( filepath: string ): Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.addImpl(filepath));
    }

    private async addImpl( filepath: string ) : Promise<void> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            // git add filepath を実行
            await git.add(filepath);
        } catch (error) {
            console.error('Error during git add:', error);
            throw error;
        }
    }

    /*
     * Git Delete
     */
    async Delete( filepath: string ): Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.deleteImpl(filepath));
    }

    private async deleteImpl( filepath: string ) : Promise<void> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            await git.rm(filepath );
        } catch (error) {
            console.error('Error during git rm:', error);
            throw error;
        }
    }

    /*
     * Git Checkout
     */
    async CheckoutHash(filepath: string, hash: string) : Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.checkoutHashImpl(filepath, hash));
    }

    private async checkoutHashImpl(filepath: string, hash: string) : Promise<void> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            await git.checkout([hash, filepath]);
        } catch (error) {
            console.error('Error during git checkout:', error);
            throw error;
        }
    }

    /*
     * Git Checkout --ours
     */
    async CheckoutOurs( filepath: string ) : Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.checkoutOursImpl(filepath));
    }

    private async checkoutOursImpl( filepath: string ) : Promise<void> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            await git.checkout(['--ours', filepath]);
        } catch (error) {
            console.error('Error during git checkout:', error);
            throw error;
        }
    }

    /*
     * Git Checkout --theirs
     */
    async CheckoutTheirs( filepath: string ) : Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.checkoutTheirsImpl(filepath));
    }

    private async checkoutTheirsImpl( filepath: string ) : Promise<void> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            await git.checkout(['--theirs', filepath]);
        } catch (error) {
            console.error('Error during git checkout:', error);
            throw error;
        }
    }

    /*
     * Git Log
     */
    async Log() : Promise<ReadonlyArray<DefaultLogFields>> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir()
            };
            const git: SimpleGit = simpleGit(options);

            const result = await git.log({maxCount: 100});
            return result.all

        } catch (error) {
            console.error('Error during git log:', error);
            throw error;
        }
    }

    /*
     * Git LogDetail
     */
    async LogDetail(hash: string) : Promise<DiffResult> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            return await git.diffSummary([`${hash}^`, hash]);
        } catch (error) {
            console.error('Error during git logdetail:', error);
            throw error;
        }
    }

    /*
     * Git FileLog
     */
    async FileLog(filepath: string) : Promise<ReadonlyArray<DefaultLogFields>> {
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: this.baseDir(),
            };
            const git: SimpleGit = simpleGit(options);

            const result = await git.log({file:filepath,maxCount: 100});
            return result.all

        } catch (error) {
            console.error('Error during git filelog:', error);
            throw error;
        }
    }
}
