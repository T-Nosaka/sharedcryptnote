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
    hasRemote: boolean;
    remoteUrl: string;
    hasUpstream: boolean;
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
        } else {
            // キーが無くてもホスト鍵確認のプロンプトで止まらないようにする
            options.config = [
            `core.sshCommand=ssh -o StrictHostKeyChecking=no -F /dev/null`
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
            await newinstance.fixCloneBranch();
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
     * clone直後のブランチ補正
     * bareリポジトリのHEADが master のまま main がpushされている等、
     * clone先のHEADブランチが存在しない場合は実在するリモートブランチへ切り替える
     */
    async fixCloneBranch() : Promise<void> {
        try {
            const git: SimpleGit = simpleGit({ baseDir: this.baseDir() });

            // HEADにcommitがあれば通常のcloneなので何もしない
            try {
                await git.raw(['rev-parse', '--verify', 'HEAD']);
                return;
            } catch {
                // 未誕生ブランチ。リモートブランチを探す
            }

            const branches = await git.branch(['-r']);
            const remoteBranches = branches.all
                .map(branch => branch.trim())
                .filter(branch => branch.startsWith('origin/') && !branch.includes('->'))
                .map(branch => branch.slice('origin/'.length));
            if (remoteBranches.length === 0) {
                // 空のリポジトリのclone。そのまま使う
                return;
            }

            const target = ['main', 'master'].find(name => remoteBranches.includes(name))
                ?? remoteBranches[0];
            await git.checkout(['-b', target, `origin/${target}`]);
        } catch (error) {
            console.error('Error during fixCloneBranch:', error);
        }
    }

    /*
     * リポジトリ名の検証
     * パストラバーサルとファイルシステムで使えない文字を弾く
     */
    static validateRepoName( name: string ) : string | null {
        const trimmed = name.trim();
        if (trimmed.length === 0) {
            return 'Please enter a repository name';
        }
        if (trimmed.length > 100) {
            return 'Repository name is too long';
        }
        if (trimmed === '.' || trimmed === '..' || trimmed.startsWith('.') || trimmed.startsWith('-')) {
            return 'That repository name cannot be used';
        }
        if (/[\/\\:*?"<>|\u0000-\u001f]/.test(trimmed)) {
            return 'Repository name contains invalid characters';
        }
        return null;
    }

    /*
     * ローカル新規作成 (git init)
     * リモートを持たないローカル専用リポジトリを作る
     */
    static async init( basepath: string, name:string, username:string, email:string ) : Promise<GitInfo> {
        const nameError = GitInfo.validateRepoName(name);
        if (nameError) {
            throw new Error(nameError);
        }
        const trimmed = name.trim();

        await fs.mkdir(basepath, { recursive: true });

        const target = path.join(basepath, trimmed);
        try {
            await fs.access(target);
            throw new Error('A repository with the same name already exists');
        } catch (error) {
            if (error instanceof Error && error.message.includes('already exists')) {
                throw error;
            }
            // 存在しない場合はそのまま作成へ進む
        }

        await fs.mkdir(target);
        try {
            const options: Partial<SimpleGitOptions> = {
                baseDir: target,
                binary: 'git',
                maxConcurrentProcesses: 6,
                timeout: {
                    block: 20000,
                },
            };
            const git: SimpleGit = simpleGit(options);

            // 初期ブランチは main に固定する
            await git.init(['-b', 'main']);

            const newinstance = new GitInfo( trimmed, basepath );
            await newinstance.SetBasicConfig(email,username);

            return newinstance;
        } catch (error) {
            // 中途半端な状態を残さない
            await fs.rm(target, { recursive: true, force: true }).catch(() => undefined);
            console.error('Error during git init:', error);
            throw error;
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

        const result : StatusReulst = { changedFiles : [], branch: '', ahead: 0, behind: 0, hasRemote: false, remoteUrl: '', hasUpstream: false };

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
            // commit がまだ無いリポジトリでは branch() が空になるため status 側で補う
            result.branch = brresult.current || status.current || '';
            // ローカル専用リポジトリ判定
            const remotes = await git.getRemotes(true);
            result.hasRemote = remotes.length > 0;
            const origin = remotes.find(remote => remote.name === 'origin') ?? remotes[0];
            result.remoteUrl = origin?.refs.fetch ?? '';
            result.hasUpstream = status.tracking != null;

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
                timeout: {
                    block: 20000,
                },
            };
            // SSH鍵ファイル作成
            if (this.sshkey != undefined) {
                sshkeyfile = await GitInfo._makesshkeyfile(this.sshkey);
            }
            if( sshkeyfile != undefined ) {
                options.config = [
                `core.sshCommand=ssh -i ${sshkeyfile} -o StrictHostKeyChecking=no -F /dev/null`
                ];
            } else {
                // キーが無くてもホスト鍵確認のプロンプトで止まらないようにする
                options.config = [
                `core.sshCommand=ssh -o StrictHostKeyChecking=no -F /dev/null`
                ];
            }

            const git: SimpleGit = simpleGit(options);

            // ローカル専用リポジトリでは push できない
            const remotes = await git.getRemotes();
            if (remotes.length === 0) {
                throw new Error('No remote repository is configured (local-only repository)');
            }

            // upstream が無い場合は初回 push として -u を付ける
            const status = await git.status();
            if (status.tracking == null) {
                const branch = (await git.branch()).current || status.current;
                if (!branch) {
                    throw new Error('No branch to push (please commit first)');
                }
                await git.push(['-u', 'origin', branch]);
            } else {
                // git push を実行
                await git.push();
            }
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
                timeout: {
                    block: 20000,
                },
            };
            // SSH鍵ファイル作成
            if (this.sshkey != undefined) {
                sshkeyfile = await GitInfo._makesshkeyfile(this.sshkey);
            }
            if( sshkeyfile != undefined ) {
                options.config = [
                `core.sshCommand=ssh -i ${sshkeyfile} -o StrictHostKeyChecking=no -F /dev/null`
                ];
            } else {
                // キーが無くてもホスト鍵確認のプロンプトで止まらないようにする
                options.config = [
                `core.sshCommand=ssh -o StrictHostKeyChecking=no -F /dev/null`
                ];
            }

            const git: SimpleGit = simpleGit(options);

            // ローカル専用リポジトリでは pull できない
            const remotes = await git.getRemotes();
            if (remotes.length === 0) {
                throw new Error('No remote repository is configured (local-only repository)');
            }

            // upstream が無い場合は先に push が必要
            const status = await git.status();
            if (status.tracking == null) {
                throw new Error('Upstream is not set. Please push first (if the remote already has history, use clone instead)');
            }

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
                timeout: {
                    block: 20000,
                },
            };
            // SSH鍵ファイル作成
            if (this.sshkey != undefined) {
                sshkeyfile = await GitInfo._makesshkeyfile(this.sshkey);
            }
            if( sshkeyfile != undefined ) {
                options.config = [
                `core.sshCommand=ssh -i ${sshkeyfile} -o StrictHostKeyChecking=no -F /dev/null`
                ];
            } else {
                // キーが無くてもホスト鍵確認のプロンプトで止まらないようにする
                options.config = [
                `core.sshCommand=ssh -o StrictHostKeyChecking=no -F /dev/null`
                ];
            }

            const git: SimpleGit = simpleGit(options);

            // ローカル専用リポジトリでは fetch する相手がいないので何もしない
            const remotes = await git.getRemotes();
            if (remotes.length === 0) {
                return;
            }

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
     * リモートURLの検証
     * 引数注入と ext:: 等の危険なトランスポートを弾く
     */
    static validateRemoteUrl( url: string ) : string | null {
        const trimmed = url.trim();
        if (trimmed.length === 0) {
            return 'Please enter a remote URL';
        }
        if (trimmed.startsWith('-') || /[\s\u0000-\u001f]/.test(trimmed)) {
            return 'That remote URL cannot be used';
        }
        // https:// ssh:// git:// 形式、または git@github.com:user/repo.git 形式のみ許可
        if (/^(https?|ssh|git):\/\/[^\s]+$/.test(trimmed)) {
            return null;
        }
        if (/^[\w.-]+@[\w.-]+:[^\s]+$/.test(trimmed)) {
            return null;
        }
        return 'Invalid remote URL format';
    }

    /*
     * リモート追加 (origin固定)
     * 相手は空のリポジトリ前提。履歴がある相手へは clone を使う
     */
    async AddRemote( url: string, sshkey?: string ): Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.addRemoteImpl(url, sshkey));
    }

    private async addRemoteImpl( url: string, sshkey?: string ) : Promise<void> {
        const urlError = GitInfo.validateRemoteUrl(url);
        if (urlError) {
            throw new Error(urlError);
        }
        const git: SimpleGit = simpleGit({ baseDir: this.baseDir() });
        const remotes = await git.getRemotes();
        if (remotes.length > 0) {
            throw new Error('A remote is already configured');
        }
        await git.addRemote('origin', url.trim());
        if (sshkey != undefined) {
            this.sshkey = sshkey;
        }
    }

    /*
     * リモート修正 (URLとSSHキー)
     * sshkey が空の場合は既存のキーを維持する
     */
    async UpdateRemote( url: string, sshkey?: string ): Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.updateRemoteImpl(url, sshkey));
    }

    private async updateRemoteImpl( url: string, sshkey?: string ) : Promise<void> {
        const urlError = GitInfo.validateRemoteUrl(url);
        if (urlError) {
            throw new Error(urlError);
        }
        const git: SimpleGit = simpleGit({ baseDir: this.baseDir() });
        const remotes = await git.getRemotes();
        if (!remotes.some(remote => remote.name === 'origin')) {
            throw new Error('No remote is configured');
        }
        await git.remote(['set-url', 'origin', url.trim()]);
        if (sshkey != undefined && sshkey.length > 0) {
            this.sshkey = sshkey;
        }
    }

    /*
     * リモート削除
     * upstream と保存済みSSHキーも消してローカル専用に戻す
     */
    async DeleteRemote(): Promise<void> {
        return GitInfo.withRepoLock(this.baseDir(), () => this.deleteRemoteImpl());
    }

    private async deleteRemoteImpl() : Promise<void> {
        const git: SimpleGit = simpleGit({ baseDir: this.baseDir() });
        const remotes = await git.getRemotes();
        if (!remotes.some(remote => remote.name === 'origin')) {
            throw new Error('No remote is configured');
        }
        await git.removeRemote('origin');
        // upstream 設定が残っていれば解除する（無ければエラーになるので無視）
        await git.branch(['--unset-upstream']).catch(() => undefined);
        this.sshkey = undefined;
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

            // commit がまだ無いリポジトリでは履歴は空
            try {
                await git.raw(['rev-parse', '--verify', 'HEAD']);
            } catch {
                return [];
            }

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

            try {
                return await git.diffSummary([`${hash}^`, hash]);
            } catch {
                // 親が無い root commit は空ツリーと比較する
                const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
                return await git.diffSummary([EMPTY_TREE, hash]);
            }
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

            // commit がまだ無いリポジトリでは履歴は空
            try {
                await git.raw(['rev-parse', '--verify', 'HEAD']);
            } catch {
                return [];
            }

            const result = await git.log({file:filepath,maxCount: 100});
            return result.all

        } catch (error) {
            console.error('Error during git filelog:', error);
            throw error;
        }
    }
}
