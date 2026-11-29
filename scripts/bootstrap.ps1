param([switch]$Cpu)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$venvPath = Join-Path $projectRoot '.venv'
$venvPython = Join-Path $venvPath 'Scripts/python.exe'

# Reuse the project environment, or create it from the installed Python.
if (-not (Test-Path -LiteralPath $venvPython)) {
    & python -m venv $venvPath
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the project virtual environment.' }
}

# Select the official CUDA wheel on NVIDIA machines. Use -Cpu to force the CPU wheel.
$torchBuild = 'cpu'
if (-not $Cpu -and (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) {
    $gpus = & nvidia-smi --list-gpus
    if ($LASTEXITCODE -eq 0 -and $gpus) { $torchBuild = 'cu128' }
}
& $venvPython -m pip install "torch==2.10.0+$torchBuild" --index-url "https://download.pytorch.org/whl/$torchBuild"
if ($LASTEXITCODE -ne 0) { throw 'PyTorch installation failed.' }

# The backend file supplies Flask and NumPy. The other packages support cleaning and training.
$backendRequirements = Join-Path $projectRoot 'backend/requirements.txt'
& $venvPython -m pip install -r $backendRequirements 'pandas>=2.2,<4' 'scikit-learn>=1.6,<2' `
    'matplotlib>=3.10,<4' 'jupyterlab>=4.3,<5' 'ipykernel>=6.29,<8'
if ($LASTEXITCODE -ne 0) { throw 'Project dependency installation failed.' }

. (Join-Path $venvPath 'Scripts/Activate.ps1')
& $venvPython -c 'import torch; print("PyTorch", torch.__version__, "| CUDA available:", torch.cuda.is_available())'
if ($LASTEXITCODE -ne 0) { throw 'Could not import PyTorch after installation.' }
Write-Host 'Environment ready. Open the notebook with python -m jupyterlab model/src/train.ipynb from the project root.'
