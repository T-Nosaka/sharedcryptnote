import { getServerSession } from "next-auth";
import { NextRequest, NextResponse } from "next/server";
import { authOptions } from "@/app/lib/auth";
import { isEmailAllowed } from "@/app/lib/allowlist";
import path from "path";
import { UserInfo } from "@/app/models/userinfo";
import fs from 'fs/promises';
import { DEFAULTENCODE, encryptExtensions } from "@/app/utils/constants";
import * as Encoding from 'encoding-japanese';
import * as fsa from 'fs';

/**
 * ファイルの内容を保存する
 * .chi はブラウザ側で暗号化済みの暗号文を base64 で受け取り、そのまま書く
 * （E2EE。パスワードも平文もサーバーに来ない）。
 * raw 指定時は拡張子によらず base64 の生バイト列をそのまま書く。
 * @param req NextRequestオブジェクト (bodyにfilePathとcontent、encodingを含む)
 * @returns 成功メッセージまたはエラーレスポンス
 */
export async function POST(req: NextRequest) {
  try {
    const { gitinfostr: gitinfostr, fileEncoding, editingFilePath, fileExtension, content, contentBase64, raw } = await req.json();

    if (!editingFilePath || (typeof content === 'undefined' && typeof contentBase64 === 'undefined')) {
      return NextResponse.json({ error: 'File path and content are required' }, { status: 400 });
    }

    if (!editingFilePath || typeof fileExtension === 'undefined') {
      return NextResponse.json({ error: 'File path and ext are required' }, { status: 400 });
    }

    const session = await getServerSession(authOptions);

    if (!session) {
      return NextResponse.json({ error: 'session is required' }, { status: 400 });
    }
    // ALLOWUSERS 制限: 許可外メアドは 403（既存セッション対策）
    if (!isEmailAllowed(session.user?.email)) {
      return NextResponse.json({ error: 'Forbidden: email not allowed' }, { status: 403 });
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
    const absoluteFilePath = path.resolve(baseDir, editingFilePath);
    if (absoluteFilePath !== baseDir && !absoluteFilePath.startsWith(baseDir + path.sep)) {
      return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
    }

    // ディレクトリが存在するか確認し、なければ作成
    const dir = path.dirname(absoluteFilePath);
    try {
      await fs.access(dir);
    } catch (error) {
      await fs.mkdir(dir, { recursive: true });
    }

    const isEncrypted = !!(fileExtension && encryptExtensions.includes((fileExtension as string).toLowerCase()));
    if (raw || isEncrypted) {
      if (typeof contentBase64 !== 'string') {
        return NextResponse.json({ error: 'contentBase64 is required for encrypted files' }, { status: 400 });
      }
      fsa.writeFileSync(absoluteFilePath, Buffer.from(contentBase64, 'base64'));
    } else if (fileEncoding == DEFAULTENCODE) {
      await fs.writeFile(absoluteFilePath, content, { encoding: (fileEncoding || DEFAULTENCODE) as BufferEncoding });
    } else {
      const unicodeArray = Encoding.stringToCode(content);
      const sjisArray = Encoding.convert(unicodeArray, {
        to: fileEncoding,
        from: 'UNICODE'
      });
      const strcontent = new Uint8Array(sjisArray);
      fsa.writeFileSync(absoluteFilePath, strcontent);
    }

    return NextResponse.json({ message: 'File saved successfully!' });
  } catch (error) {
    console.error('Error writing file:', error);
    return NextResponse.json({ error: 'Failed to save file content' }, { status: 500 });
  }
}
