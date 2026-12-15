import { getServerSession } from "next-auth";
import { NextRequest, NextResponse } from "next/server";
import { authOptions } from "@/app/lib/auth";
import { isEmailAllowed } from "@/app/lib/allowlist";
import { UserInfo } from "@/app/models/userinfo";
import path from "path";
import fs from 'fs/promises';
import { DEFAULTENCODE, encryptExtensions } from "@/app/utils/constants";
import * as fsa from 'fs';

/**
 * ファイルの内容を読み込む
 * .chi は暗号文のまま base64 で返す（復号はブラウザ側 = E2EE）。
 * raw 指定時は拡張子によらず生バイト列を base64 で返す。
 * @param req NextRequestオブジェクト
 * @returns ファイルの内容またはエラーレスポンス
 */
export async function POST(req: NextRequest) {
  try {

    const { gitinfostr, fileEncoding, relativeFilePath, fileExtension, raw } = await req.json();

    const session = await getServerSession(authOptions);

    if (!session) {
      return NextResponse.json({ error: 'session is required' }, { status: 400 });
    }
    // ALLOWUSERS 制限: 許可外メアドは 403（既存セッション対策）
    if (!isEmailAllowed(session.user?.email)) {
      return NextResponse.json({ error: 'Forbidden: email not allowed' }, { status: 403 });
    }

    if (!relativeFilePath) {
      return NextResponse.json({ error: 'File path is required' }, { status: 400 });
    }

    //ユーザー取得
    const userinfo : UserInfo = session.user.info;
    const gitinfo = await userinfo.getGitInfo(gitinfostr);
    if(!gitinfo ){
        return NextResponse.json({ error: 'need select repository' }, { status: 400 });
    }

    // セキュリティチェック: ルートディレクトリより上を参照しないようにする
    // path.resolve で正規化してから比較する（.. による脱出と sibling prefix 攻撃を防ぐ）
    const baseDir = path.resolve(gitinfo.baseDir());
    const absoluteFilePath = path.resolve(baseDir, relativeFilePath);
    if (absoluteFilePath !== baseDir && !absoluteFilePath.startsWith(baseDir + path.sep)) {
      return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
    }

    // ファイルが存在し、ファイルであることを確認
    const stats = await fs.stat(absoluteFilePath);
    if (!stats.isFile()) {
      return NextResponse.json({ error: 'Path is not a file' }, { status: 400 });
    }

    const isEncrypted = !!(fileExtension && encryptExtensions.includes((fileExtension as string).toLowerCase()));
    if (raw || isEncrypted) {
      // 暗号文（または生バイト列）をそのまま返す。パスワードは受け取らない。
      const bytes = fsa.readFileSync(absoluteFilePath);
      return NextResponse.json({ contentBase64: bytes.toString('base64') });
    }

    // 指定された文字コードでファイルの内容を読み込む
    let content = ""
    if (fileEncoding == DEFAULTENCODE) {
        content = await fs.readFile(absoluteFilePath, { encoding: fileEncoding as BufferEncoding });
    } else {
        const buffer = fsa.readFileSync(absoluteFilePath);
        const uint8Array = new Uint8Array(buffer);
        content = new TextDecoder(fileEncoding).decode(uint8Array);
    }

    return NextResponse.json({ content });
  } catch (error ) {
    console.error('Error reading file:', error);
    return NextResponse.json({ error: 'Failed to read file content' }, { status: 500 });
  }
}
