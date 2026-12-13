package reader

import (
	"strings"

	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/traditionalchinese"
	"golang.org/x/text/transform"
)

// decodeGB18030 用 GB18030（兼容 GBK/GB2312）解码并打分。
func decodeGB18030(raw []byte) (string, int) {
	return decodeScore(simplifiedchinese.GB18030.NewDecoder(), raw)
}

// decodeBig5 用 Big5 解码并打分。
func decodeBig5(raw []byte) (string, int) {
	return decodeScore(traditionalchinese.Big5.NewDecoder(), raw)
}

func decodeScore(dec transform.Transformer, raw []byte) (string, int) {
	out, _, err := transform.Bytes(dec, raw)
	if err != nil {
		return "", -1 << 30
	}
	s := string(out)
	return s, scoreText(s)
}

// scoreText 越大越像“正确解码后的中文正文”。
func scoreText(s string) int {
	if s == "" {
		return -1 << 30
	}
	score := 0
	common := 0
	const commonSimplified = "的一是了我不人在他有这个上们来到时大地为子中你说生国年着就那和要她出也得里后自以会家可下而过天去能对小多然于心学么之都好看起发当没成只如事把还用第样道想作种开美总从无情己面最女但现前些所同日手又行意动方期它头经长儿回位分爱老因很给名法间斯知世什两次使身者被高已亲其进此话常与活正感这麼们来说时会对过还发当没与学国为动经长爱现问间给点将两让从无后里"
	const commonTrad = "這個們說時會來對過還發當沒與學國為動經長愛現問間給點將兩讓從無後裡"

	for _, r := range s {
		switch {
		case r == 0xFFFD:
			score -= 200
		case r == 0:
			score -= 200
		case r < 0x20 && r != '\n' && r != '\r' && r != '\t':
			score -= 30
		case r >= 0xE000 && r <= 0xF8FF: // 私用区，通常是错码
			score -= 80
		case r >= 0x4E00 && r <= 0x9FFF:
			score++ // 汉字密度加分
		}
	}
	for _, r := range s {
		if strings.ContainsRune(commonSimplified, r) || strings.ContainsRune(commonTrad, r) {
			common++
			if common > 4000 { // 正文再长，评分也已足够明显，避免 O(n²)
				break
			}
		}
	}
	score += common * 4
	return score
}
