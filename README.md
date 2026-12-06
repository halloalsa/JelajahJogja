# JelajahJogja

JelajahJogja adalah aplikasi web statis berbasis peta untuk menjelajahi 16 desa wisata, wisata alternatif, dan sentra kerajinan edukatif di Daerah Istimewa Yogyakarta. Aplikasi ini kini dilengkapi fitur Location-Based Service (LBS) untuk tugas akhir mata kuliah Global Positioning System.

## Fitur

- Peta interaktif Leaflet dengan 16 destinasi, filter kategori dan wilayah, pencarian, favorit, hero, dan destinasi pilihan.
- Tombol **Lokasi Saya** untuk mengambil posisi pengguna sekali pakai, menampilkan marker pengguna beserta lingkaran akurasi.
- Perhitungan jarak haversine ke setiap destinasi, urutan terdekat, filter radius 5–50 km, dan lencana tiga destinasi terdekat.
- Rute dari lokasi pengguna ke destinasi memakai Leaflet Routing Machine dengan layanan OSRM publik, lengkap dengan ringkasan jarak, waktu, dan tombol hapus rute.
- Ulasan destinasi berbasis Supabase REST API: daftar ulasan, rata-rata rating, formulir kirim ulasan, dan lencana "Contoh" untuk data seed.
- Catatan privasi yang menjelaskan penanganan lokasi dan ulasan.
- Chatbot rule-based berbasis data destinasi lokal.

## Struktur Berkas

```
JelajahJogja/
├── index.html
├── script.js
├── chatbot.js
├── config.js
├── lbs.js
├── reviews.js
├── style.css
├── chatbot.css
├── lbs.css
├── data/destinations.json
└── supabase/
    ├── schema.sql
    └── seed.sql
```

> Catatan: pada repositori ini berkas aplikasi berada di dalam folder `JelajahJogja/`. Jalankan perintah server dari folder tersebut.

## Menjalankan Secara Lokal

Geolocation hanya berfungsi pada konteks aman. Membuka `index.html` langsung lewat `file://` **tidak mendukung** Geolocation dan juga dapat memblokir pemuatan `data/destinations.json`. Gunakan server lokal:

```bash
cd JelajahJogja
python -m http.server 8000
```

Lalu buka `http://localhost:8000` di peramban. Izinkan akses lokasi saat tombol **Lokasi Saya** ditekan.

## Menyiapkan Supabase

1. Buat proyek baru di Supabase.
2. Buka SQL Editor, jalankan isi `supabase/schema.sql`, lalu `supabase/seed.sql`.
   - `schema.sql` membuat tabel `public.reviews`, indeks, Row Level Security, dan hak akses anon.
   - `seed.sql` mengisi 10 ulasan contoh dengan `is_sample = true`.
3. Buka `config.js`, lalu isi:
   - `SUPABASE_URL` dengan Project URL.
   - `SUPABASE_PUBLISHABLE_KEY` dengan publishable key proyek.
4. Publishable key memang bersifat publik. Keamanan data bergantung pada kebijakan Row Level Security yang aktif.
5. Bila konfigurasi dikosongkan atau koneksi gagal, bagian ulasan menampilkan "Ulasan belum tersedia" dan aplikasi tetap berjalan normal.

Jangan memakai kunci rahasia tingkat server pada kode sisi peramban. Cukup gunakan publishable key.

## Catatan OSRM

Rute memakai layanan OSRM publik di `https://router.project-osrm.org/route/v1`. Layanan ini hanya layak untuk demo dan pengembangan, bukan untuk penggunaan produksi dengan trafik tinggi. Untuk kebutuhan produksi, gunakan instans OSRM sendiri atau layanan routing berbayar.

## Catatan Gambar

Folder `images/` belum tersedia. Aplikasi otomatis memakai tampilan fallback bergradien dengan ikon pin ketika gambar destinasi tidak dapat dimuat, sehingga antarmuka tetap rapi tanpa folder gambar.
