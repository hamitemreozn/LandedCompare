/** Company backup, restore and the write gate (Phase 21). */
import type { Shape } from './analysis'

export const recoveryTr = {
  title: 'Şirket yedeği',
  body: 'Bu şirketin bütün kayıtlarını tek dosyada indirir: ürünler, tedarikçiler, müşteriler, projeler, siparişler, sevkiyatlar, rezervasyonlar ve stok hareketleri. Dosyayı bu bilgisayar dışında bir yerde saklayın.',
  scope: 'Parola veya giriş bilgisi içermez. Kullanıcı hesaplarını geri yüklemez; kullanıcı listesi yalnızca bilgi olarak dosyadadır.',
  export: 'Şirket yedeğini indir',
  exporting: 'Yedek hazırlanıyor…',
  done: '{{filename}} hazırlandı ve indirilmek üzere tarayıcıya verildi ({{count}} kayıt).',
  failed: 'Yedek oluşturulamadı. Hiçbir dosya üretilmedi.',
  restore: {
    title: 'Yedekten geri yükle',
    body: 'Şirketin bütün kayıtlarını seçtiğiniz dosyadakilerle değiştirir. Yedekten sonra girilen her şey kaldırılır. Kullanıcılar ve yetkiler değişmez.',
    ownerOnly: 'Geri yükleme şirketin bütün kayıtlarını değiştirdiği için yalnızca şirket sahibinin hesabıyla yapılır. Siz yöneticisiniz: yedek indirebilirsiniz, geri yükleyemezsiniz.',
    owners: 'Şirket sahibi: {{names}}',
    file: 'Yedek dosyası',
    reading: 'Dosya kontrol ediliyor…',
    invalid: 'Bu dosya kullanılamaz',
    invalidReasons: {
      NOT_A_BACKUP: 'Bu, LandedCompare şirket yedeği değil.',
      TOO_NEW: 'Dosya uygulamanın daha yeni bir sürümüyle oluşturulmuş. Sayfayı yenileyip tekrar deneyin.',
      DAMAGED: 'Dosya bozulmuş, eksik veya değiştirilmiş. Başka bir yedek kullanın.',
    },
    from: '{{date}} tarihinde alınmış “{{name}}” yedeği.',
    otherCompany: 'Dikkat: bu yedek başka bir şirkete ait. Devam ederseniz kayıtları “{{name}}” şirketine yazılır.',
    record: 'Kayıt türü',
    now: 'Şu an',
    inFile: 'Dosyada',
    archiveNote: 'Şu anki kayıtlar silinmeden önce sunucuda saklanır ve aşağıdaki listeden indirilebilir. Son üç geri yüklemenin öncesi tutulur.',
    lockNote: 'Geri yükleme bitene kadar kimse kayıt yapamaz. Başka kullanıcılara haber verin.',
    confirm: 'Onaylamak için şirket adını yazın: {{name}}',
    go: 'Kayıtları bu yedekle değiştir',
    running: 'Geri yükleniyor…',
    restored: 'Geri yükleme tamamlandı. {{count}} kayıt yazıldı ve dosyayla karşılaştırılarak doğrulandı.',
    unchanged: 'Geri yükleme yapılmadı. Kayıtlarınız olduğu gibi duruyor.',
    unknown: 'Sunucudan yanıt alınamadı; geri yüklemenin tamamlanıp tamamlanmadığı bilinmiyor. “Tekrar sor” işlemi iki kez yapmaz.',
    askAgain: 'Tekrar sor',
    stillClosed: 'Kayıt yapma hâlâ kapalı olabilir. Aşağıdan açabilirsiniz.',
  },
  tables: {
    products: 'Ürünler', suppliers: 'Tedarikçiler', customers: 'Müşteriler', customer_statuses: 'Müşteri durumları', projects: 'Teklif projeleri', quotes: 'Teklifler',
    purchase_orders: 'Satın alma siparişleri', inbound_shipments: 'Gelen sevkiyatlar', warehouse_receipts: 'Mal kabul belgeleri',
    inventory_reservations: 'Rezervasyonlar', outbound_shipments: 'Müşteri sevkiyatları', inventory_movements: 'Stok hareketleri',
  },
  archives: {
    title: 'Önceki geri yüklemelerden önceki kayıtlar',
    taken: 'Değiştirildiği tarih',
    by: 'Geri yükleyen',
    records: 'Kayıt sayısı',
    download: 'İndir',
  },
  lock: {
    title: 'Kayıt yapma kapalı',
    body: 'Bir geri yükleme başlatılmış ve yazma henüz açılmamış. Görüntüleme açık. Süren bir geri yükleme varsa açma işlemi onun bitmesini bekler; yarıda kalmış bir geri yükleme kayıtlarınızı değiştirmemiştir.',
    release: 'Kayıt yapmayı aç',
    ownerOnly: 'Bunu yalnızca şirket sahibi açabilir.',
  },
} as const

export type RecoveryText = Shape<typeof recoveryTr>

export const recoveryEn: RecoveryText = {
  title: 'Company backup',
  body: 'Downloads every record of this company in one file: products, suppliers, customers, projects, orders, shipments, reservations and stock movements. Keep it somewhere other than this computer.',
  scope: 'It contains no passwords or sign-in information. It does not restore user accounts; the user list is in the file for reference only.',
  export: 'Download company backup', exporting: 'Preparing the backup…', done: '{{filename}} was prepared and handed to the browser for download ({{count}} records).',
  failed: 'The backup could not be created. No file was produced.',
  restore: {
    title: 'Restore from a backup', body: 'Replaces every record of the company with those in the file you choose. Everything entered after the backup is removed. Users and roles do not change.',
    ownerOnly: 'A restore replaces every record of the company, so it is done only from the company owner’s account. You are an administrator: you can download a backup but not restore one.', owners: 'Company owner: {{names}}',
    file: 'Backup file', reading: 'Checking the file…', invalid: 'This file cannot be used',
    invalidReasons: {
      NOT_A_BACKUP: 'This is not a LandedCompare company backup.', TOO_NEW: 'The file was made by a newer version of the application. Refresh the page and try again.',
      DAMAGED: 'The file is damaged, incomplete or edited. Use another backup.',
    },
    from: 'Backup of “{{name}}” taken on {{date}}.', otherCompany: 'Careful: this backup belongs to another company. If you continue, its records are written to “{{name}}”.',
    record: 'Record type', now: 'Now', inFile: 'In the file',
    archiveNote: 'The current records are kept on the server before they are removed, and can be downloaded from the list below. The state before the last three restores is kept.',
    lockNote: 'Nobody can save until the restore is finished. Tell the other users.', confirm: 'Type the company name to confirm: {{name}}', go: 'Replace the records with this backup', running: 'Restoring…',
    restored: 'Restore complete. {{count}} records were written and checked against the file.', unchanged: 'Nothing was restored. Your records are exactly as they were.',
    unknown: 'The server did not answer, so it is not known whether the restore finished. “Ask again” will not do it twice.', askAgain: 'Ask again',
    stillClosed: 'Saving may still be closed. You can open it below.',
  },
  tables: {
    products: 'Products', suppliers: 'Suppliers', customers: 'Customers', customer_statuses: 'Customer statuses', projects: 'Quote projects', quotes: 'Quotes', purchase_orders: 'Purchase orders',
    inbound_shipments: 'Inbound shipments', warehouse_receipts: 'Goods receipts', inventory_reservations: 'Reservations', outbound_shipments: 'Customer shipments', inventory_movements: 'Stock movements',
  },
  archives: { title: 'Records from before earlier restores', taken: 'Replaced on', by: 'Restored by', records: 'Records', download: 'Download' },
  lock: {
    title: 'Saving is closed',
    body: 'A restore was started and saving has not been reopened. Viewing works. If a restore is still running, opening waits for it to finish; an interrupted restore has not changed your records.',
    release: 'Open saving', ownerOnly: 'Only a company owner can open it.',
  },
}
