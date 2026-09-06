// InSnitch Export & Backup Utilities

function exportToCSV(users, filename = "insnitch_list.csv") {
  if (!users || users.length === 0) {
    alert("Não há dados para exportar nesta lista.");
    return;
  }

  const headers = ["Username", "Nome Completo", "Verificado", "Link do Perfil"];
  const rows = users.map(u => [
    `"${(u.username || "").replace(/"/g, '""')}"`,
    `"${(u.full_name || "").replace(/"/g, '""')}"`,
    u.is_verified ? "Sim" : "Não",
    `"https://www.instagram.com/${u.username}/"`
  ]);

  const csvContent = "\uFEFF" + [headers.join(","), ...rows.map(r => r.join(","))].join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadJSON(data, filename = "insnitch_backup.json") {
  const jsonString = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonString], { type: "application/json;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function readFileAsJSON(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(e.target.result);
        resolve(parsed);
      } catch (err) {
        reject(new Error("Arquivo de backup corrompido ou formato JSON inválido."));
      }
    };
    reader.onerror = () => reject(new Error("Falha ao ler o arquivo."));
    reader.readAsText(file);
  });
}

window.InSnitchExport = {
  exportToCSV,
  downloadJSON,
  readFileAsJSON
};
