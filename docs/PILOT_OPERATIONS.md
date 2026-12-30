# Pilot işletim notları

Uygulamayı kullanan şirketteki sorumlu kişi için. Kurulum ve yayın adımları:
[Deployment](DEPLOYMENT.md).

## Her hafta

1. **Şirket yedeğini indir.** Şirket → *Şirket yedeğini indir*. Dosyayı bu
   bilgisayarın dışında bir yere koy. Uygulama bunu hatırlatmaz.
2. **Tam sunucu dökümünü al.** Kullanıcı hesaplarını yalnızca bu içerir.
   Komutlar [Deployment](DEPLOYMENT.md) içinde, 4. adımda.

Ücretsiz Supabase planı kendiliğinden yedek almaz. İkisini de kimin yapacağı
isimle belli olsun.

## Bir şey yanlış görünüyorsa

| Durum | Ne yapılır |
| --- | --- |
| Stok rakamı raftakiyle tutmuyor | Ürünün hareket geçmişine bak. Yanlış hareketi *geri al*; nedeni bulunmuyorsa *Stok sayımı* gir. Hareketler silinmez, düzeltme de kayıt olarak kalır |
| Yanlış mal kabul veya sevkiyat girildi | Belgeyi aç ve geri al. Stok ve rezervasyon birlikte düzelir |
| "Bu kayıt siz düzenlerken başka bir yerde değiştirildi" | Yeniden yükle, güncel hâline bakıp tekrar gir |
| "Yine de yap" sorusu çıktı | Uygulama bir riski ve ürünleri adıyla söylüyor: stok eksiye düşecek, başkasına ayrılmış mal gidecek, rezervasyondan fazlası gönderilecek ya da aynı mal için ikinci sevkiyat açılacak. Rafta durum gerçekten öyleyse onayla; değilse *İptal* deyip miktarı düzelt. Her risk ayrı sorulur |
| "Kayıt yapma kapalı" | Bir geri yükleme sürüyor ya da yarım kalmış. Görüntüleme çalışır. Süren yoksa şirket sahibi Şirket ekranından açar |
| Sunucuya ulaşılamıyor | Önce interneti kontrol et. İnternet varsa Supabase projesi hareketsizlikten duraklamış olabilir; Supabase panelinden devam ettirilir. Bu sırada kayıtları kâğıda yaz, uygulama çevrimdışı kayıt almaz |
| Çok şey bozuldu, eski hâle dönmek gerekiyor | Aşağıya bak |

## Yedekten geri yükleme

Yalnızca şirket sahibi yapabilir. **Yedekten sonra girilen her şey kaldırılır.**

1. Diğer kullanıcılara haber ver.
2. Şirket → *Yedekten geri yükle* ve dosyayı seç. Ekran şu anki sayıları
   dosyadakilerle yan yana gösterir. Kırmızı rakam, kayıt azalacak demektir.
3. Şirket adını yazıp onayla.
4. Sonuç üç şeyden biridir: *tamamlandı*, *yapılmadı*, *bilinmiyor*.
   Bilinmiyorsa **Tekrar sor**; işlem iki kez yapılmaz.

Yanlış dosya yüklendiyse: önceki kayıtlar aynı ekrandaki listeden indirilip geri
yüklenebilir. Son üç geri yüklemenin öncesi saklanır.

## Logo Tiger ile paralel çalışma

Resmî stok ve değerleme Logo Tiger'dadır. Stok ekranındaki *CSV indir* ile alınan
liste onunla karşılaştırılır. Fark varsa önce hareket geçmişine bakılır, sonra
sayım girilir.
